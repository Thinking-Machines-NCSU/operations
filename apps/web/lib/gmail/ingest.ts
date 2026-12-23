import "server-only";
import { captures, emails, syncState } from "@operations/core";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { BadPayload, list, need, obj, opt, time } from "../drive/ingest";
import { people } from "./address";
import { isAccountMail, removeSecrets } from "./private";
import { approvedReplies, claimReply, recordOutcome } from "./replies";

// Handles what the Apps Script in integrations/gmail-sync sends. The app remembers where the script got to in the
// mailbox, and moves that forward in the same transaction that saves the mail, so nothing is lost or saved twice.

export const GMAIL_CHANNEL = "gmail";
const STATE_KEY = "gmail";
/** Google forgets old positions after about a week, so ours is moved at least this often. */
const STALE_MS = 24 * 3_600_000;
const MAX_TEXT = 10_000;

export type GmailAccount = { addresses: string[]; from: string; fromName: string; readAt: string };
type Meta = { account?: GmailAccount; savedAt?: string };

export async function handleGmail(payload: unknown): Promise<object> {
  const p = obj(payload);
  switch (p.type) {
    case "check":
      return check();
    case "account":
      return saveAccount({
        addresses: Array.isArray(p.addresses) ? p.addresses.flatMap((a) => (typeof a === "string" ? people(a).map((x) => x.address) : [])) : [],
        from: need(p, "from"), fromName: opt(p, "fromName", 200) ?? "", readAt: new Date().toISOString(),
      }, position(p), p.reset === true);
    case "messages":
      return saveMessages(list(p.messages), p.historyId === undefined ? undefined : position(p));
    case "claim":
      return { reply: await claimReply(uuid(p), (await gmailState()).account) };
    case "result": {
      const outcome = need(p, "outcome");
      if (outcome !== "done" && outcome !== "failed" && outcome !== "unknown") throw new BadPayload("unknown outcome");
      await recordOutcome(uuid(p), outcome, opt(p, "error"));
      return { ok: true };
    }
    default:
      throw new BadPayload("unknown type");
  }
}

function position(p: Record<string, unknown>) {
  const v = need(p, "historyId", 30);
  if (!/^\d+$/.test(v)) throw new BadPayload("historyId must be a number");
  return v;
}
function uuid(p: Record<string, unknown>) {
  const v = need(p, "id", 36);
  if (!/^[0-9a-f-]{36}$/.test(v)) throw new BadPayload("id is not valid");
  return v;
}

// --- State -------------------------------------------------------------------------------------

export async function gmailState() {
  const [row] = await getDb().select().from(syncState).where(eq(syncState.key, STATE_KEY));
  const meta = (row?.meta ?? {}) as Meta;
  return { historyId: row?.cursor ?? null, lastCheck: row?.lastRunAt ?? null, account: meta.account, savedAt: meta.savedAt ?? null };
}

const olderThan = (iso: string | null | undefined, ms: number) => !iso || Date.now() - Date.parse(iso) > ms;

async function check() {
  await getDb().update(syncState).set({ lastRunAt: new Date() }).where(eq(syncState.key, STATE_KEY));
  const { historyId, account, savedAt } = await gmailState();
  return { historyId, savedAt, stale: olderThan(savedAt, STALE_MS), needAccount: olderThan(account?.readAt, 24 * 3_600_000), replies: await approvedReplies() };
}

/** `historyId` is only a starting point: it's used the first time, or when the script had to start over. */
async function saveAccount(account: GmailAccount, historyId: string, reset: boolean) {
  const now = new Date();
  await getDb()
    .insert(syncState)
    .values({ key: STATE_KEY, cursor: historyId, lastRunAt: now, meta: { account, savedAt: now.toISOString() } satisfies Meta })
    .onConflictDoUpdate({
      target: syncState.key,
      set: reset
        ? { cursor: historyId, meta: { account, savedAt: now.toISOString() } satisfies Meta }
        : { meta: sql`${syncState.meta} || ${JSON.stringify({ account })}::jsonb` },
    });
  const state = await gmailState();
  return { historyId: state.historyId, savedAt: state.savedAt };
}

// --- Mail --------------------------------------------------------------------------------------

/** Postgres can't store NUL, and one-line fields must stay on one line. */
const clean = (s: string) => s.replace(/\u0000/g, "");
const line = (o: Record<string, unknown>, k: string, max = 2000) => clean(opt(o, k, max) ?? "").replace(/\s+/g, " ").trim();

const stamp = (d: Date) =>
  d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Mail the club sent can still carry someone else's words: a forward, or quoted text the script couldn't take out. */
const quotesSomeone = (subject: string, text: string) =>
  /^\s*(fwd?|fw)\s*:/i.test(subject) || /^\s*>|^-{3,}\s*(Forwarded|Original) message|^Begin forwarded message|^\*?From:/im.test(text);

async function saveMessages(messages: Record<string, unknown>[], historyId: string | undefined) {
  let saved = 0;
  await getDb().transaction(async (tx) => {
    for (const m of messages) {
      const id = need(m, "id");
      const sentAt = new Date(time(m, "at"));
      const subject = line(m, "subject") || "(no subject)";
      const body = clean(typeof m.text === "string" ? m.text : "").slice(0, MAX_TEXT).trim();
      if (isAccountMail(`${line(m, "from")} ${line(m, "replyTo")}`, subject, body)) continue;
      const [from] = people(line(m, "from"));
      const to = people(line(m, "to", 20_000));
      const cc = people(line(m, "cc", 20_000));
      const [replyTo] = people(line(m, "replyTo"));
      const fromClub = m.fromClub === true;
      const attachments = (Array.isArray(m.attachments) ? m.attachments : []).filter((a) => typeof a === "string").slice(0, 20);
      const url = opt(m, "url", 1000);
      // Mail someone rescued from spam is heard now, whenever it was sent.
      const postedAt = m.late === true ? new Date() : sentAt;
      const late = postedAt.getTime() - sentAt.getTime() > 3_600_000;
      const [capture] = await tx
        .insert(captures)
        .values({
          source: "gmail", externalRef: id, channelId: GMAIL_CHANNEL, postedAt,
          author: fromClub ? "Club account" : from ? `${from.name ? `${from.name} ` : ""}<${from.address}>` : "Unknown sender",
          context: `Email “${subject.slice(0, 200)}”${fromClub ? ` to ${to.slice(0, 3).map((p) => p.address).join(", ") || "?"}` : ""}${late ? `, sent ${stamp(sentAt)}` : ""}`,
          text: [removeSecrets(body), ...attachments.map((a) => `[attachment: ${clean(a as string).replace(/\s+/g, " ").slice(0, 200)}]`)].filter(Boolean).join("\n") || "(no new text)",
          url: url?.startsWith("https://mail.google.com/") ? url : null,
        })
        .onConflictDoNothing()
        .returning({ id: captures.id });
      if (!capture) continue;
      await tx.insert(emails).values({
        captureId: capture.id, threadId: need(m, "threadId"), subject, fromAddress: from?.address ?? "", sentAt, fromClub,
        replyTo: replyTo && replyTo.address !== from?.address ? replyTo.address : null,
        to: to.map((p) => p.address), cc: cc.map((p) => p.address),
        outside: !fromClub || quotesSomeone(subject, body),
      });
      saved++;
    }
    if (historyId) {
      // Never backwards, in case an old request arrives late.
      await tx
        .update(syncState)
        .set({
          cursor: sql`greatest(${syncState.cursor}::numeric, ${historyId}::numeric)::text`,
          meta: sql`${syncState.meta} || ${JSON.stringify({ savedAt: new Date().toISOString() })}::jsonb`,
        })
        .where(eq(syncState.key, STATE_KEY));
    }
  });
  return { ok: true, saved };
}
