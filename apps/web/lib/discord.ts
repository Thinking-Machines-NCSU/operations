import "server-only";
import { captures } from "@operations/core";
import { sql } from "drizzle-orm";
import { getDb } from "./db";
import { access } from "./access";

const API = "https://discord.com/api/v10";
const DISCORD_EPOCH = 1420070400000n;

type Channel = {
  name: string;
  /** For the agent: what's in it, so it knows what a message there means and where to search. */
  about: string;
  /** How many of its earlier messages come with new ones from it. Everything older is one search away. */
  earlier: number;
};
/** Where officers work things out: a short message often answers one several back. In replays, never more than 7. */
const WORKING = { earlier: 8 };
/** Only officers post here, and each post stands on its own. */
const POSTS = { earlier: 0 };
/** Any member can post. New messages mostly arrive together, and a reply quotes what it answers. */
const MEMBERS = { earlier: 3 };

/** Channels the agent can read, by id. Ids aren't secret. */
const CHANNELS: Record<string, Channel> = {
  "1503838456487612466": { name: "#officers", about: "officers planning and deciding. Search here for who agreed to do what, and why something was decided", ...WORKING },
  "1496279012606214174": { name: "#announcements", about: "what the club told all members. Search here for what was announced, and when", ...POSTS },
  "1486569343859953774": { name: "#onboarding", about: "the learning materials the club recommends to people starting out, like 3Blue1Brown, Karpathy and Andrew Ng. Search here for what to send a beginner", ...POSTS },
  "1552106308155609118": { name: "#meeting-materials", about: "links to where the club keeps its docs, slides and meeting videos. Search here for the link to something from a meeting", ...POSTS },
  "1577096550537232475": { name: "#uncs", about: "officers asking the NC State professors in the Discord for advice. Search here for what a professor suggested", ...WORKING },
  "1587501487594930407": { name: "#research", about: "the club's research projects. Search here for ideas, results and who's working on what", ...WORKING },
  "1545263543811833996": { name: "#opportunities", about: "jobs, hackathons and events that anyone shares. Most aren't the club's own", ...MEMBERS },
  "1485449847564800013": { name: "#general", about: "members chatting. Search here for questions members asked and what they thought of meetings", ...MEMBERS },
};
export const CLUB_CHANNELS: Record<string, string> = Object.fromEntries(Object.entries(CHANNELS).map(([id, c]) => [id, c.name]));
/** The channel officers run the club from. Its last messages help explain news from anywhere else. */
export const OFFICERS_CHANNEL = "1503838456487612466";
export const earlierIn = (channelId: string | null) => CHANNELS[channelId ?? ""]?.earlier;
/** What each of these channels is for, a line each. */
export const channelGuide = (ids: string[]) => ids.flatMap((id) => (CHANNELS[id] ? [`- ${CHANNELS[id].name}: ${CHANNELS[id].about}.`] : [])).join("\n");
/** Where any member can post. Here, whoever isn't an officer or a professional is saved without a name. */
const MEMBER_CHANNELS = new Set(["1545263543811833996", "1485449847564800013"]);
/** Busy with chat, so its messages are handled together, up to an hour later. */
export const SLOW_CHANNELS = new Set(["1485449847564800013"]);
const PROFESSIONAL = /^professionals?$/i;
export const A_MEMBER = "A member";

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

class DiscordError extends Error { constructor(readonly status: number, message: string) { super(message); } }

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
    if (!res.ok) throw new DiscordError(res.status, `Discord ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }
  throw new Error(`Discord rate limit on ${path}`);
}

const snowflakeAt = (d: Date) => ((BigInt(d.getTime()) - DISCORD_EPOCH) << 22n).toString();
export const displayName = (u: DiscordUser) => u.global_name || u.username;
export const messageUrl = (channelId: string, messageId: string) =>
  `https://discord.com/channels/${access.discordGuildId}/${channelId}/${messageId}`;

async function professionalRoles() {
  const roles = await discordGet<{ id: string; name: string }[]>(`/guilds/${access.discordGuildId}/roles`);
  return roles.filter((r) => PROFESSIONAL.test(r.name.trim())).map((r) => r.id);
}
export const hasProfessionalRole = () => professionalRoles().then((r) => r.length > 0, () => false);

/** The ones with the Officer or Professional role now. Someone who has left the server has neither. */
async function namedPeople(ids: string[]) {
  const professional = await professionalRoles();
  if (!professional.length) throw new Error("There's no role called Professional in the Discord server, so the app can't tell whose names to keep.");
  const named = new Set([access.discordOfficerRoleId, ...professional].filter(Boolean));
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 5) {
    await Promise.all(ids.slice(i, i + 5).map(async (id) => {
      try {
        const member = await discordGet<{ roles: string[] }>(`/guilds/${access.discordGuildId}/members/${id}`);
        if (member.roles.some((r) => named.has(r))) found.add(id);
      } catch (e) {
        // Anything else stops the import: a name is never let through, or left out, because Discord was busy.
        if (!(e instanceof DiscordError) || e.status !== 404) throw e;
      }
    }));
  }
  return found;
}

/** What the bot can see of each channel: its latest message's day, null if it sees none, or "blocked". */
export const channelAccess = () => Promise.all(Object.entries(CLUB_CHANNELS).map(async ([id, name]) => {
  try {
    const [last] = await discordGet<DiscordMessage[]>(`/channels/${id}/messages?limit=1`);
    return { name, sees: last ? new Date(last.timestamp) : null };
  } catch { return { name, sees: "blocked" as const }; }
}));

/** Message text with <@id> mentions shown as @name, plus attachment names. */
function messageText(m: DiscordMessage, isNamed: (u: DiscordUser) => boolean) {
  let text = m.content;
  for (const u of m.mentions ?? []) {
    const name = isNamed(u) ? u.member?.nick || displayName(u) : "member";
    text = text.replaceAll(`<@${u.id}>`, `@${name}`).replaceAll(`<@!${u.id}>`, `@${name}`);
  }
  const files = (m.attachments ?? []).map((a) => (isNamed(m.author) ? `[attachment: ${a.filename}]` : "[attachment]"));
  return [text, ...files].filter(Boolean).join("\n");
}

/** All messages in a channel between two instants, oldest first. */
export async function fetchChannelMessages(channelId: string, from: Date, to: Date): Promise<DiscordMessage[]> {
  const out: DiscordMessage[] = [];
  let after = snowflakeAt(from);
  for (let page = 0; page < 50; page++) {
    const batch = await discordGet<DiscordMessage[]>(`/channels/${channelId}/messages?limit=100&after=${after}`).catch((e) => {
      if (e instanceof DiscordError && e.status === 403) throw new Error(`The bot can't read ${CLUB_CHANNELS[channelId] ?? "a channel"}. Give it View Channel and Read Message History there.`);
      throw e;
    });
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
  const open = messages.filter((m) => MEMBER_CHANNELS.has(m.channel_id));
  const people = open.flatMap((m) => [m, ...(m.referenced_message ? [m.referenced_message] : [])]).flatMap((m) => [m.author, ...(m.mentions ?? [])]).filter((u) => !u.bot);
  const named = people.length ? await namedPeople([...new Set(people.map((u) => u.id))]) : new Set<string>();
  const rows = messages.map((m) => {
    // Left out here, where messages come in, so no one who reads them later ever gets the name. The link still leads to it.
    const isNamed = (u: DiscordUser) => Boolean(u.bot) || !MEMBER_CHANNELS.has(m.channel_id) || named.has(u.id);
    const by = (u: DiscordUser) => (isNamed(u) ? displayName(u) : A_MEMBER);
    const replyTo = m.referenced_message ? `(replying to ${by(m.referenced_message.author)}: "${messageText(m.referenced_message, isNamed).slice(0, 120)}")\n` : "";
    return {
      source: "discord_channel" as const,
      externalRef: m.id,
      author: by(m.author),
      authorDiscordId: isNamed(m.author) ? m.author.id : null,
      channelId: m.channel_id,
      context: CLUB_CHANNELS[m.channel_id] ?? `#${m.channel_id}`,
      text: replyTo + messageText(m, isNamed),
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
      set: { text: sql`excluded.text`, channelId: sql`excluded.channel_id`, author: sql`excluded.author`, authorDiscordId: sql`excluded.author_discord_id` },
    })
    .returning({ id: captures.id, externalRef: captures.externalRef });
  const byRef = new Map(saved.map((r) => [r.externalRef, r.id]));
  return messages.map((m) => byRef.get(m.id)!).filter(Boolean);
}
