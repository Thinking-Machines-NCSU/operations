import "server-only";
import { captures, clubItems, emails, officers, OPEN_REPLY, replyDrafts, type ActivityAction, type ClubItem, type DraftKind, type ReplyClick, type ReplyDraft } from "@operations/core";
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { logActivity, saveChange, type Actor, type Tx } from "../activity";
import { Problem } from "../answer";
import { getDb } from "../db";
import { gmailState } from "../gmail/ingest";
import { removeSecrets } from "../private";
import type { DraftStatus, DraftSummary, DraftView } from "./view";

// Drafts that belong to tasks. The app and officers' agents both go through here. Each change locks the draft first, so
// two clicks can't both win, and nothing goes out unless it's exactly what the officer saw.
// The Gmail script's side is lib/gmail/replies.ts.

/** Google ends a script run after 6 minutes. If we've heard nothing by now, we won't. */
export const LOST_AFTER_MS = 10 * 60_000;
export const MAX_DRAFT = 10_000;

export type By = Extract<Actor, { kind: "officer" }> & { name: string };
const SENDS: Record<DraftKind, boolean> = { email: true, /** The bot can only read, until it's allowed to post. */ discord: false, instagram: false };
const NAME: Record<DraftKind, string> = { email: "email reply", discord: "Discord post", instagram: "Instagram caption" };
export const draftName = (kind: DraftKind) => NAME[kind];
const STANDS: Record<DraftStatus, string> = {
  draft: "drafted, not sent", approved: "on its way", sending: "on its way", sent: "sent", drafted: "in Gmail as a draft", failed: "didn't send", unknown: "may or may not have been sent: an officer has to check Gmail",
};
/** "email reply, drafted, not sent" */
export const describeDraft = (d: DraftSummary) => `${NAME[d.kind]}, ${d.kind !== "email" && d.status === "sent" ? "posted" : STANDS[d.status]}`;

const real = isNull(replyDrafts.runId);
export const isLost = (d: ReplyDraft) => d.status === "unknown" || (d.status === "sending" && Date.now() - (d.claimedAt?.getTime() ?? 0) > LOST_AFTER_MS);
const editable = (d: ReplyDraft) => d.status === "draft" || d.status === "failed";
export const draftVersion = (d: Pick<ReplyDraft, "text" | "to" | "cc" | "subject" | "channel">) =>
  createHash("sha256").update(JSON.stringify([d.text, d.to, d.cc, d.subject, d.channel])).digest("hex").slice(0, 10);

// --- Reading --------------------------------------------------------------------------------------

/** Which of these tasks have an open draft. */
export async function draftSummaries(taskIds: string[], runId: string | null = null): Promise<Record<string, DraftSummary>> {
  const rows = taskIds.length ? await getDb().select({ itemId: replyDrafts.itemId, kind: replyDrafts.kind, status: replyDrafts.status }).from(replyDrafts)
    .where(and(runId ? eq(replyDrafts.runId, runId) : real, inArray(replyDrafts.itemId, taskIds), inArray(replyDrafts.status, [...OPEN_REPLY]))) : [];
  return Object.fromEntries(rows.map((r) => [r.itemId!, { kind: r.kind, status: r.status as DraftStatus }]));
}

const shown = and(real, notInArray(replyDrafts.status, ["discarded", "replaced"]));
/** The open one comes first; at most one is. */
const newest = [desc(sql`${replyDrafts.status} in ('draft', 'approved', 'sending', 'failed', 'unknown')`), desc(replyDrafts.createdAt)] as const;
const UUID = /^[0-9a-f-]{36}$/;
const none = () => new Problem("This task has no draft.", "gone");

export async function draftView(itemId: string): Promise<DraftView> {
  const [row] = UUID.test(itemId) ? await getDb().select({ draft: replyDrafts, editor: officers.name }).from(replyDrafts)
    .innerJoin(clubItems, and(eq(clubItems.id, replyDrafts.itemId), isNull(clubItems.deletedAt))).leftJoin(officers, eq(officers.id, replyDrafts.editedById))
    .where(and(shown, eq(replyDrafts.itemId, itemId))).orderBy(...newest).limit(1) : [];
  if (!row) throw none();
  const { draft: d, editor } = row;
  return {
    id: d.id, itemId, kind: d.kind, text: d.text, version: draftVersion(d), status: d.status as DraftStatus, mode: d.mode, error: d.error, lost: isLost(d), canSend: SENDS[d.kind],
    changed: d.editedAt && { who: editor ?? "A former officer", via: d.editedVia, at: d.editedAt.toISOString() }, channel: d.channel, email: d.kind === "email" ? await emailPart(d) : null,
  };
}

async function emailPart(d: ReplyDraft): Promise<DraftView["email"]> {
  const [thread, gmail] = await Promise.all([
    getDb().select({ capture: captures, email: emails }).from(emails).innerJoin(captures, eq(captures.id, emails.captureId)).where(eq(emails.threadId, d.threadId!)).orderBy(asc(emails.sentAt)),
    gmailState(),
  ]);
  const answering = thread.find((m) => m.capture.id === d.captureId)?.email;
  return {
    from: gmail.account?.from ?? "the club's Gmail address", to: d.to, cc: d.cc, others: d.others, subject: d.subject,
    answered: Boolean(answering && thread.some((m) => m.email.fromClub && m.email.sentAt > answering.sentAt)),
    replyToDiffers: answering?.replyTo ? answering.fromAddress : null,
    thread: thread.map(({ capture, email }) => ({ author: capture.author ?? "Unknown sender", at: email.sentAt.toISOString(), text: capture.text, url: capture.url, answering: capture.id === d.captureId })),
  };
}

// --- Changing -------------------------------------------------------------------------------------

type Held = { draft: ReplyDraft; item: ClubItem };
/** The task's draft as it is now, held until the change is saved. Always the draft first, then its task. */
async function hold(tx: Tx, itemId: string): Promise<Held> {
  const [draft] = UUID.test(itemId) ? await tx.select().from(replyDrafts).where(and(shown, eq(replyDrafts.itemId, itemId))).orderBy(...newest).limit(1).for("update") : [];
  const [item] = draft ? await tx.select().from(clubItems).where(and(eq(clubItems.id, itemId), isNull(clubItems.deletedAt))).for("update") : [];
  if (!draft || !item) throw none();
  return { draft, item };
}

/** Says someone got there first, with how the draft is now. Thrown outside the transaction, so that's what's saved. */
class Beaten extends Error {}
async function change(itemId: string, run: (tx: Tx, held: Held) => Promise<void>) {
  try {
    await getDb().transaction(async (tx) => run(tx, await hold(tx, itemId)));
  } catch (e) {
    if (e instanceof Beaten) throw new Problem<DraftView>(e.message, "changed", await draftView(itemId));
    throw e;
  }
}
const CHANGED = "Someone changed this draft since you opened it.", HANDLED = "Someone already handled this draft.";

const click = (by: By, did: ReplyClick["did"]) =>
  sql`${replyDrafts.clicks} || ${JSON.stringify([{ at: new Date().toISOString(), officerId: by.id, name: by.name, did, ...(by.via ? { via: by.via } : {}) } satisfies ReplyClick])}::jsonb`;
const set = (tx: Tx, d: ReplyDraft, values: Record<string, unknown>) => tx.update(replyDrafts).set({ ...values, updatedAt: new Date() }).where(eq(replyDrafts.id, d.id));
const log = (tx: Tx, by: Actor, d: Pick<ReplyDraft, "id">, action: ActivityAction) => logActivity(tx, by, action, { replyId: d.id });

/** Only line endings are touched: anything else would move the text under someone who's typing. */
export function checkText(raw: string) {
  const text = raw.replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  if (text.length > MAX_DRAFT) throw new Problem(`That's too long (${MAX_DRAFT.toLocaleString("en-US")} characters at most).`);
  if (removeSecrets(text) !== text) throw new Problem("Not saved: that looks like it has a password, code, key or sign-in link in it. Take that part out to save the rest.", "secret");
  return text;
}

/** Saves the text, and whether everyone on the email is copied, if it's still the version they started from. */
export async function saveDraft(by: By, itemId: string, o: { text: string; version: string; everyone?: boolean }) {
  const text = checkText(o.text);
  await change(itemId, async (tx, { draft }) => {
    if (!editable(draft)) throw new Beaten(HANDLED);
    const next = { ...draft, text, cc: o.everyone === undefined ? draft.cc : o.everyone ? draft.others : [] };
    // Also their own save that got through although they never heard back.
    if (draftVersion(next) === draftVersion(draft)) return;
    if (draftVersion(draft) !== o.version) throw new Beaten(CHANGED);
    await set(tx, draft, { text, cc: next.cc, editedById: by.id, editedVia: by.via ?? null, editedAt: new Date() });
  });
}

/** Starts a Discord post or Instagram caption for a task, or adds an email reply that's been worked out already. */
export async function startDraft(by: By, itemId: string, values: Partial<typeof replyDrafts.$inferInsert> & { kind: DraftKind }, inside?: Tx) {
  const work = async (tx: Tx) => {
    const [item] = UUID.test(itemId) ? await tx.select().from(clubItems).where(and(eq(clubItems.id, itemId), isNull(clubItems.runId), isNull(clubItems.deletedAt))).for("update") : [];
    if (!item) throw new Problem("That task was deleted.", "gone");
    if (item.kind !== "task") throw new Problem("Only tasks can have a draft.");
    const [there] = await tx.select({ kind: replyDrafts.kind }).from(replyDrafts).where(and(eq(replyDrafts.itemId, itemId), inArray(replyDrafts.status, [...OPEN_REPLY])));
    if (there) throw new Problem(`${item.ref} already has a draft: ${NAME[there.kind]}. Finish or discard that one first.`);
    const channel = values.channel?.replace(/^#+/, "").trim() || null;
    if (channel && channel.length > 100) throw new Problem("That channel's name is too long.");
    const text = checkText(values.text ?? "");
    const [draft] = await tx.insert(replyDrafts).values({
      subject: item.title, to: [], others: [], ...values, text, channel: values.kind === "discord" ? channel : null, itemId, editedById: by.id, editedVia: by.via ?? null, editedAt: new Date(),
    }).returning();
    await log(tx, by, draft!, "drafted_reply");
  };
  await (inside ? work(inside) : getDb().transaction(work));
}

/** Hands it to the Gmail script, to send or to leave in Gmail as a draft. */
export const approveDraft = (by: By, itemId: string, o: { mode: "send" | "draft"; version: string }) => change(itemId, async (tx, { draft }) => {
  if (!SENDS[draft.kind]) throw new Problem(`The app can't post ${draft.kind === "discord" ? "on Discord" : "on Instagram"} yet. Copy the text, post it yourself, then mark it posted.`);
  if (!editable(draft)) throw new Beaten(HANDLED);
  if (draftVersion(draft) !== o.version) throw new Beaten(CHANGED);
  if (!draft.text.trim()) throw new Problem("The draft is empty.");
  await set(tx, draft, { status: "approved", mode: o.mode, approvedAt: new Date(), claimedAt: null, error: null, clicks: click(by, o.mode) });
  await log(tx, by, draft, o.mode === "send" ? "sent_reply" : "put_in_gmail");
});

const finish = async (tx: Tx, by: Actor, item: ClubItem, done: boolean) => { if (item.done !== done) await saveChange(tx, by, item, { done }); };

/** Before the script has picked it up, or after someone marked a post as up when it wasn't. */
export const takeBack = (by: By, itemId: string) => change(itemId, async (tx, { draft, item }) => {
  if (draft.status !== "approved" && !(draft.status === "sent" && draft.kind !== "email")) throw new Beaten(draft.status === "draft" ? HANDLED : "It's too late to take this back.");
  await set(tx, draft, { status: "draft", clicks: click(by, "cancel") });
  await log(tx, by, draft, "took_back_reply");
  await finish(tx, by, item, false);
});

export const discardDraft = (by: By, itemId: string) => change(itemId, async (tx, { draft }) => {
  if (!editable(draft)) throw new Beaten(HANDLED);
  await set(tx, draft, { status: "discarded", clicks: click(by, "discard") });
  await log(tx, by, draft, "discarded_reply");
});

/** An officer put the post up themselves. */
export const markPosted = (by: By, itemId: string) => change(itemId, async (tx, { draft, item }) => {
  if (draft.kind === "email") throw new Problem("Emails are sent from the app or Gmail.");
  if (!editable(draft)) throw new Beaten(HANDLED);
  await set(tx, draft, { status: "sent", mode: "send", clicks: click(by, "posted") });
  await log(tx, by, draft, "posted_draft");
  await finish(tx, by, item, true);
});

/** After "check Gmail": the officer says whether it's there. */
export const settleDraft = (by: By, itemId: string, there: boolean) => change(itemId, async (tx, { draft, item }) => {
  if (!isLost(draft)) throw new Beaten(HANDLED);
  await set(tx, draft, { status: there ? (draft.mode === "send" ? "sent" : "drafted") : "draft", error: null, clicks: click(by, there ? "mark_done" : "mark_not_done") });
  if (there && draft.mode === "send") await finish(tx, by, item, true);
});

/** It went out, so its task is finished. Credited to whoever approved it. Call it in the transaction that saves that. */
export async function finishSent(tx: Tx, draft: ReplyDraft) {
  if (draft.status !== "sent" || !draft.itemId) return;
  const [item] = await tx.select().from(clubItems).where(and(eq(clubItems.id, draft.itemId), isNull(clubItems.deletedAt))).for("update");
  const last = draft.clicks.findLast((c) => c.did === "send");
  const [officer] = last ? await tx.select({ id: officers.id }).from(officers).where(eq(officers.id, last.officerId)) : [];
  if (item) await finish(tx, officer ? { kind: "officer", id: officer.id, via: last!.via ?? undefined } : { kind: "agent" }, item, true);
}

