import "server-only";
import { captures, replyDrafts, type ActivityAction, type Officer, type ReplyClick } from "@operations/core";
import { and, asc, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { logActivity, type Tx } from "../activity";
import { getDb } from "../db";
import type { GmailAccount } from "./ingest";

// A reply's way to Gmail. Every step is one conditional update, so two clicks or two script runs can't both win.

/** An approval the script doesn't pick up within this long lapses, so an old reply can't go out as a surprise. */
const APPROVAL_MS = 60 * 60_000;
/** Google ends a script run after 6 minutes. If we've heard nothing by now, we won't. */
export const LOST_AFTER_MS = 10 * 60_000;
export const MAX_REPLY = 10_000;

const real = (id: string) => and(eq(replyDrafts.id, id), isNull(replyDrafts.runId));
const click = (officer: Officer, did: ReplyClick["did"]) =>
  sql`${replyDrafts.clicks} || ${JSON.stringify([{ at: new Date().toISOString(), officerId: officer.id, name: officer.name, did } satisfies ReplyClick])}::jsonb`;

/** Runs an officer's click, and puts it on the timeline if it was in time. */
const clicked = (id: string, officer: Officer, action: ActivityAction, run: (tx: Tx) => Promise<unknown[]>) =>
  getDb().transaction(async (tx) => {
    const won = (await run(tx)).length === 1;
    if (won) await logActivity(tx, { kind: "officer", id: officer.id }, action, { replyId: id });
    return won;
  });

// --- What officers do. Each returns false if someone else got there first. ----------------------

export async function approveReply(id: string, officer: Officer, choice: { mode: "send" | "draft"; text: string; everyone: boolean }) {
  const text = choice.text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "").trim();
  if (!text || text.length > MAX_REPLY) return false;
  return clicked(id, officer, choice.mode === "send" ? "sent_reply" : "put_in_gmail", (tx) => tx
    .update(replyDrafts)
    .set({
      status: "approved", mode: choice.mode, text, cc: choice.everyone ? sql`${replyDrafts.others}` : [],
      approvedAt: new Date(), claimedAt: null, error: null, clicks: click(officer, choice.mode), updatedAt: new Date(),
    })
    .where(and(real(id), inArray(replyDrafts.status, ["draft", "failed"])))
    .returning({ id: replyDrafts.id }));
}

/** Takes an approval back, if the script hasn't picked it up yet. */
export async function cancelReply(id: string, officer: Officer) {
  return clicked(id, officer, "took_back_reply", (tx) => tx
    .update(replyDrafts)
    .set({ status: "draft", clicks: click(officer, "cancel"), updatedAt: new Date() })
    .where(and(real(id), eq(replyDrafts.status, "approved")))
    .returning({ id: replyDrafts.id }));
}

export async function discardReply(id: string, officer: Officer) {
  return clicked(id, officer, "discarded_reply", (tx) => tx
    .update(replyDrafts)
    .set({ status: "discarded", clicks: click(officer, "discard"), updatedAt: new Date() })
    .where(and(real(id), inArray(replyDrafts.status, ["draft", "failed"])))
    .returning({ id: replyDrafts.id }));
}

/** After "check Gmail": the officer says whether it's there. */
export async function settleReply(id: string, officer: Officer, there: boolean) {
  const rows = await getDb()
    .update(replyDrafts)
    .set({
      status: there ? sql`case when ${replyDrafts.mode} = 'send' then 'sent' else 'drafted' end::reply_status` : "draft",
      error: null, clicks: click(officer, there ? "mark_done" : "mark_not_done"), updatedAt: new Date(),
    })
    .where(and(real(id), or(eq(replyDrafts.status, "unknown"), and(eq(replyDrafts.status, "sending"), lt(replyDrafts.claimedAt, new Date(Date.now() - LOST_AFTER_MS))))))
    .returning({ id: replyDrafts.id });
  return rows.length === 1;
}

// --- What the script does ------------------------------------------------------------------------

/** Replies waiting for the script, oldest first. */
export async function approvedReplies() {
  const db = getDb();
  await db
    .update(replyDrafts)
    .set({ status: "failed", error: "The Gmail script didn't pick this up within an hour, so it wasn't sent.", updatedAt: new Date() })
    .where(and(eq(replyDrafts.status, "approved"), lt(replyDrafts.approvedAt, new Date(Date.now() - APPROVAL_MS))));
  const rows = await db
    .select({ id: replyDrafts.id })
    .from(replyDrafts)
    .where(and(eq(replyDrafts.status, "approved"), isNull(replyDrafts.runId)))
    .orderBy(asc(replyDrafts.approvedAt))
    .limit(10);
  return rows.map((r) => r.id);
}

/** Hands an approved reply to the script. Only ever once per approval. */
export async function claimReply(id: string, account: GmailAccount | undefined) {
  const db = getDb();
  const [r] = await db
    .update(replyDrafts)
    .set({ status: "sending", claimedAt: new Date(), updatedAt: new Date() })
    .where(and(real(id), eq(replyDrafts.status, "approved"), gt(replyDrafts.approvedAt, new Date(Date.now() - APPROVAL_MS))))
    .returning();
  if (!r) return null;
  const [email] = await db.select({ messageId: captures.externalRef }).from(captures).where(eq(captures.id, r.captureId));
  return { mode: r.mode, threadId: r.threadId, messageId: email!.messageId, from: account?.from ?? "", fromName: account?.fromName ?? "", to: r.to, cc: r.cc, subject: r.subject, text: r.text };
}

/**
 * A late or repeated report must not undo what an officer did since, so it only counts while the reply is with the script.
 * Except "done": the email exists, so whatever the page says, it must not go out again.
 */
export async function recordOutcome(id: string, outcome: "done" | "failed" | "unknown", error?: string) {
  await getDb()
    .update(replyDrafts)
    .set({
      status: outcome === "done" ? sql`case when ${replyDrafts.mode} = 'send' then 'sent' else 'drafted' end::reply_status` : outcome,
      error: outcome === "done" ? null : error ?? null, updatedAt: new Date(),
    })
    .where(and(real(id), inArray(replyDrafts.status, outcome === "done" ? ["sending", "unknown", "draft", "approved", "failed"] : ["sending", "unknown"])));
}
