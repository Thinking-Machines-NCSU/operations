import "server-only";
import { captures, clubItems, replyDrafts } from "@operations/core";
import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "../db";
import { finishSent } from "../drafts/store";
import type { GmailAccount } from "./ingest";

// The Gmail script's side of sending a reply. Officers approve one in lib/drafts/store.ts. Every step here is one
// conditional update, so two script runs can't both win.

/** An approval the script doesn't pick up within this long lapses, so an old reply can't go out as a surprise. */
const APPROVAL_MS = 60 * 60_000;
const real = (id: string) => and(eq(replyDrafts.id, id), eq(replyDrafts.kind, "email"), isNull(replyDrafts.runId));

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
    .where(and(eq(replyDrafts.status, "approved"), eq(replyDrafts.kind, "email"), isNull(replyDrafts.runId)))
    .orderBy(asc(replyDrafts.approvedAt))
    .limit(10);
  return rows.map((r) => r.id);
}

/** Hands an approved reply to the script. Only ever once per approval, and not if its task was deleted since. */
export async function claimReply(id: string, account: GmailAccount | undefined) {
  const db = getDb();
  const [r] = await db
    .update(replyDrafts)
    .set({ status: "sending", claimedAt: new Date(), updatedAt: new Date() })
    .where(and(real(id), eq(replyDrafts.status, "approved"), gt(replyDrafts.approvedAt, new Date(Date.now() - APPROVAL_MS)),
      sql`not exists (select 1 from ${clubItems} where ${clubItems.id} = ${replyDrafts.itemId} and ${clubItems.deletedAt} is not null)`))
    .returning();
  if (!r) return null;
  const [email] = await db.select({ messageId: captures.externalRef }).from(captures).where(eq(captures.id, r.captureId!));
  return { mode: r.mode, threadId: r.threadId, messageId: email!.messageId, from: account?.from ?? "", fromName: account?.fromName ?? "", to: r.to, cc: r.cc, subject: r.subject, text: r.text };
}

/**
 * A late or repeated report must not undo what an officer did since, so it only counts while the reply is with the script.
 * Except "done": the email exists, so whatever the page says, it must not go out again.
 */
export async function recordOutcome(id: string, outcome: "done" | "failed" | "unknown", error?: string) {
  await getDb().transaction(async (tx) => {
    const [r] = await tx
      .update(replyDrafts)
      .set({
        status: outcome === "done" ? sql`case when ${replyDrafts.mode} = 'send' then 'sent' else 'drafted' end::reply_status` : outcome,
        error: outcome === "done" ? null : error ?? null, updatedAt: new Date(),
      })
      .where(and(real(id), inArray(replyDrafts.status, outcome === "done" ? ["sending", "unknown", "draft", "approved", "failed"] : ["sending", "unknown"])))
      .returning();
    if (r && outcome === "done") await finishSent(tx, r);
  });
}
