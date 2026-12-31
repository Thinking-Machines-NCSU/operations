import "server-only";
import { clubActivity, clubItems, officers, replyDrafts, type ActivityAction, type ClubItem, type ClubRole, type Officer, type OpsDb, type ReplyDraft } from "@operations/core";
import { and, desc, eq, isNull, lt, or, type SQL } from "drizzle-orm";
import { getDb } from "./db";

// What happened to the club's items and replies, and who did it. Each entry is saved together with the change itself.

/** A transaction, so a change and its entry are saved together or not at all. */
export type Tx = Parameters<Parameters<OpsDb["transaction"]>[0]>[0];
/** Google Calendar doesn't tell us which person made an edit. */
export type Actor = { kind: "agent" } | { kind: "google" } | { kind: "officer"; id: string; /** Their own agent, like "Claude", when it did this for them. */ via?: string };
export const AGENT: Actor = { kind: "agent" };
export const GOOGLE: Actor = { kind: "google" };

export async function logActivity(tx: Tx, actor: Actor, action: ActivityAction, about: { itemId: string } | { replyId: string }, detail?: string | null) {
  await tx.insert(clubActivity).values({ actor: actor.kind, officerId: actor.kind === "officer" ? actor.id : null, via: actor.kind === "officer" ? actor.via : null, action, detail: detail || null, at: new Date(), ...about });
}

const day = (d: string | null) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "none");
/** "17:30" → "5:30 pm" */
const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}${t.slice(3) === "00" ? "" : `:${t.slice(3)}`} ${Number(t.slice(0, 2)) < 12 ? "am" : "pm"}`;
const hours = (i: ClubItem) => (i.startTime ? `${clock(i.startTime)}${i.endTime ? `–${clock(i.endTime)}` : ""}` : "all day");

/** The main thing that changed, and the rest in a few words. Null if nothing an officer would notice did. */
export function describeChange(before: ClubItem, after: ClubItem): { action: ActivityAction; detail: string | null } | null {
  const said: string[] = [];
  const moved = <K extends keyof ClubItem>(key: K, label: string, show: (v: ClubItem[K]) => string = (v) => String(v ?? "none")) => {
    if (before[key] !== after[key]) said.push(`${label}${show(before[key])} → ${show(after[key])}`);
  };
  if (before.title !== after.title) said.push(after.kind === "memory" ? `was “${before.title}”` : `renamed from “${before.title}”`);
  moved("date", after.kind === "task" ? "due " : "date ", day);
  if (hours(before) !== hours(after)) said.push(`time ${hours(before)} → ${hours(after)}`);
  moved("location", "place ");
  moved("assignee", "owner ");
  moved("role", "role ");
  if (before.notes !== after.notes && !after.deletedAt) said.push("notes updated");
  if (before.meetingId !== after.meetingId) said.push(after.meetingId ? "added to a meeting" : "taken out of its meeting");
  if (before.standing !== after.standing) said.push(after.standing ? "now a standing rule" : "no longer a standing rule");
  const published = before.calendar !== after.calendar;
  const where = after.calendar ? `on the ${after.calendar}' calendar` : "taken off Google Calendar";
  const only = said.join(", ") || null;
  if (!before.deletedAt && after.deletedAt) return { action: "deleted", detail: only };
  if (before.deletedAt && !after.deletedAt) return { action: "restored", detail: only };
  if (before.done !== after.done) return { action: after.done ? "done" : "reopened", detail: only };
  if (published && !said.length) return { action: "published", detail: where };
  if (published) said.push(where);
  return said.length ? { action: "changed", detail: said.join(", ") } : null;
}

type ItemChange = Partial<typeof clubItems.$inferInsert>;

/** Who finished a task, kept in step with whether it's done. */
function withDone(item: ClubItem, set: ItemChange, actor: Actor, now: Date): ItemChange {
  if (set.done === undefined || set.done === item.done) return set;
  return { ...set, doneAt: set.done ? now : null, doneById: set.done && actor.kind === "officer" ? actor.id : null };
}

/** Changes an item and records it, unless it's a test run's. `detail` replaces the automatic description. */
export async function saveChange(tx: Tx, actor: Actor, item: ClubItem, set: ItemChange, detail?: string) {
  const now = new Date();
  const [after] = await tx.update(clubItems).set({ ...withDone(item, set, actor, now), updatedAt: now }).where(eq(clubItems.id, item.id)).returning();
  const change = after && !after.runId ? describeChange(item, after) : null;
  if (change) await logActivity(tx, actor, change.action, { itemId: item.id }, detail ?? change.detail);
  return after;
}

/** Adds an item and records it, unless it's a test run's. */
export async function saveNew(tx: Tx, actor: Actor, values: typeof clubItems.$inferInsert) {
  const [item] = await tx.insert(clubItems).values(values).returning();
  if (!item!.runId) await logActivity(tx, actor, "created", { itemId: item!.id });
  return item!;
}

/** An officer's click on one of the club's own items. `change` sees it as it is now; null means there's nothing to do. Returns the item after the change. */
export async function officerChange(id: string, officer: Officer, change: (item: ClubItem) => ItemChange | null) {
  return getDb().transaction(async (tx) => {
    const [item] = await tx.select().from(clubItems).where(and(eq(clubItems.id, id), isNull(clubItems.runId))).for("update");
    const set = item && change(item);
    return set ? saveChange(tx, { kind: "officer", id: officer.id }, item, set) : undefined;
  });
}

// --- The timeline ---------------------------------------------------------------------------------

export type ActivityEntry = {
  id: string;
  at: Date;
  /** An officer who was removed since has no name anymore. */
  actor: { kind: "agent" } | { kind: "google" } | { kind: "officer"; id: string | null; name: string; avatarUrl: string | null; /** Their own agent, if it did this for them. */ via: string | null };
  action: ActivityAction;
  /** A few plain words, like "due 9/8 → 9/12". May hold text from outside the club, so show it as plain text. */
  detail: string | null;
  /** The item as it is now. `gone` means it's deleted, so it can't be opened. */
  item: { id: string; kind: ClubItem["kind"]; title: string; role: ClubRole | null; gone: boolean } | null;
  /** The reply, and what became of it since: an approved one can still fail to send. */
  reply: { id: string; /** For a post, its task's title. */ subject: string; status: ReplyDraft["status"]; kind: ReplyDraft["kind"]; /** The task it's on. */ itemId: string | null } | null;
};

const MAX_ENTRIES = 100;

/** What happened in the club's space, newest first. For older ones, pass the last entry you have as `before`. */
export async function recentActivity({ before, itemId, about, limit = 30 }: { before?: { at: Date; id: string }; itemId?: string; /** Only items like this. */ about?: SQL; limit?: number } = {}): Promise<ActivityEntry[]> {
  const rows = await getDb()
    .select({ entry: clubActivity, item: clubItems, reply: replyDrafts, officer: officers })
    .from(clubActivity)
    .leftJoin(clubItems, eq(clubItems.id, clubActivity.itemId))
    .leftJoin(replyDrafts, eq(replyDrafts.id, clubActivity.replyId))
    .leftJoin(officers, eq(officers.id, clubActivity.officerId))
    .where(and(
      isNull(clubItems.runId), isNull(replyDrafts.runId), itemId ? or(eq(clubActivity.itemId, itemId), eq(replyDrafts.itemId, itemId)) : undefined, about,
      before && or(lt(clubActivity.at, before.at), and(eq(clubActivity.at, before.at), lt(clubActivity.id, before.id))),
    ))
    .orderBy(desc(clubActivity.at), desc(clubActivity.id))
    .limit(Math.min(Math.max(limit, 1), MAX_ENTRIES));
  return rows.map(({ entry, item, reply, officer }) => ({
    id: entry.id, at: entry.at, action: entry.action, detail: entry.detail,
    actor: entry.actor === "officer" ? { kind: "officer", id: officer?.id ?? null, name: officer?.name ?? "A former officer", avatarUrl: officer?.avatarUrl ?? null, via: entry.via } : { kind: entry.actor },
    item: item && { id: item.id, kind: item.kind, title: item.title, role: item.role, gone: Boolean(item.deletedAt) },
    reply: reply && { id: reply.id, subject: reply.subject, status: reply.status, kind: reply.kind, itemId: reply.itemId },
  }));
}
