import "server-only";
import { captures } from "@operations/core";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { access } from "./access";

const API = "https://discord.com/api/v10";
const DISCORD_EPOCH = 1420070400000n;

/** Channels the agent can read, by name. Ids aren't secret. */
export const CLUB_CHANNELS: Record<string, string> = {
  "1503838456487612466": "#officers",
  "1496279012606214174": "#announcements",
};

export interface DiscordUser { id: string; username: string; global_name?: string | null; bot?: boolean }
export interface DiscordMember { nick?: string | null }
export interface DiscordMessage {
  id: string;
  channel_id: string;
  content: string;
  timestamp: string;
  type: number;
  author: DiscordUser;
  mentions?: (DiscordUser & { member?: DiscordMember })[];
  mention_roles?: string[];
  attachments?: { filename: string; url: string }[];
  referenced_message?: DiscordMessage | null;
}

function botToken() {
  const t = process.env.DISCORD_BOT_TOKEN;
  if (!t) throw new Error("Missing env var DISCORD_BOT_TOKEN; see .env.example");
  return t;
}

async function discordGet<T>(path: string): Promise<T> {
  // Reads only, so retrying is safe: wait out rate limits and brief connection drops.
  for (let attempt = 0; attempt < 6; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${API}${path}`, { headers: { Authorization: `Bot ${botToken()}` }, cache: "no-store" });
    } catch (e) {
      if (attempt >= 2) throw new Error(`Discord connection failed: ${e instanceof Error ? e.message : String(e)}`);
      await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
      continue;
    }
    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { retry_after?: number };
      await new Promise((r) => setTimeout(r, Math.ceil((body.retry_after ?? 1) * 1000)));
      continue;
    }
    if (!res.ok) throw new Error(`Discord ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }
  throw new Error(`Discord rate limit on ${path}`);
}

const snowflakeAt = (d: Date) => ((BigInt(d.getTime()) - DISCORD_EPOCH) << 22n).toString();
export const displayName = (u: DiscordUser) => u.global_name || u.username;
export const messageUrl = (channelId: string, messageId: string) =>
  `https://discord.com/channels/${access.discordGuildId}/${channelId}/${messageId}`;

/** Message text with <@id> mentions shown as @name, plus attachment names. */
function messageText(m: DiscordMessage) {
  let text = m.content;
  for (const u of m.mentions ?? []) {
    const name = u.member?.nick || displayName(u);
    text = text.replaceAll(`<@${u.id}>`, `@${name}`).replaceAll(`<@!${u.id}>`, `@${name}`);
  }
  const files = (m.attachments ?? []).map((a) => `[attachment: ${a.filename}]`);
  return [text, ...files].filter(Boolean).join("\n");
}

/** All messages in a channel between two instants, oldest first. */
export async function fetchChannelMessages(channelId: string, from: Date, to: Date): Promise<DiscordMessage[]> {
  const out: DiscordMessage[] = [];
  let after = snowflakeAt(from);
  for (let page = 0; page < 50; page++) {
    const batch = await discordGet<DiscordMessage[]>(`/channels/${channelId}/messages?limit=100&after=${after}`);
    if (!batch.length) break;
    batch.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    for (const m of batch) if (new Date(m.timestamp) < to) out.push(m);
    const last = batch[batch.length - 1]!;
    if (new Date(last.timestamp) >= to || batch.length < 100) break;
    after = last.id;
  }
  // Regular messages and replies only (skip joins, pins, thread notices); skip empty and bot messages.
  return out.filter((m) => (m.type === 0 || m.type === 19) && !m.author.bot && (m.content || m.attachments?.length));
}

/** Save messages as captures (idempotent on message id). Returns capture ids in message order. */
export async function saveMessagesAsCaptures(messages: DiscordMessage[]): Promise<string[]> {
  if (!messages.length) return [];
  const rows = messages.map((m) => {
    const replyTo = m.referenced_message ? `(replying to ${displayName(m.referenced_message.author)}: "${m.referenced_message.content.slice(0, 120)}")\n` : "";
    return {
      source: "discord_channel" as const,
      externalRef: m.id,
      author: displayName(m.author),
      authorDiscordId: m.author.id,
      channelId: m.channel_id,
      context: CLUB_CHANNELS[m.channel_id] ?? `#${m.channel_id}`,
      text: replyTo + messageText(m),
      url: messageUrl(m.channel_id, m.id),
      postedAt: new Date(m.timestamp),
      // Test imports aren't triaged by the live pipeline.
      status: "done" as const,
    };
  });
  const saved = await getDb()
    .insert(captures)
    .values(rows)
    .onConflictDoUpdate({
      target: [captures.source, captures.externalRef],
      set: { text: sql`excluded.text`, channelId: sql`excluded.channel_id` },
    })
    .returning({ id: captures.id, externalRef: captures.externalRef });
  const byRef = new Map(saved.map((r) => [r.externalRef, r.id]));
  return messages.map((m) => byRef.get(m.id)!).filter(Boolean);
}
