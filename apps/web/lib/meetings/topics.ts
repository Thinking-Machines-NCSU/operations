import "server-only";
import { clubItems, meetings, meetingTopics, officers, type MeetingTopic } from "@operations/core";
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";
import { clubToday } from "@/components/dates";
import { logActivity, type Actor, type Tx } from "../activity";
import { getDb } from "../db";
import { hold, MeetingError, noSecrets, tidy, type MeetingRow } from "./store";
import type { Topic } from "./view";

// What officers want to talk about. An open topic belongs to no meeting, so it's on every officer meeting still to come,
// and moves on by itself when one passes. Ticking it files it under the meeting where it was talked about.

type Row = { topic: MeetingTopic; name: string | null };
const rows = () => getDb().select({ topic: meetingTopics, name: officers.name }).from(meetingTopics).leftJoin(officers, eq(officers.id, meetingTopics.officerId));
const kept = isNull(meetingTopics.removedAt), open = isNull(meetingTopics.doneAt);
export const topicBy = ({ topic, name }: Row) => (topic.actor === "agent" ? "The club's agent" : name ?? "A former officer");

/** The ones nobody has ticked yet, oldest first. */
export async function openTopics(runId: string | null = null) {
  const found = await rows().where(and(runId ? eq(meetingTopics.runId, runId) : isNull(meetingTopics.runId), kept, open)).orderBy(asc(meetingTopics.createdAt), asc(meetingTopics.id));
  return found.map((r) => ({ id: r.topic.id, text: r.topic.text, by: topicBy(r), via: r.topic.via }));
}

/** "2027-01-06 18:30", Eastern. */
const stamp = (d: Date) => d.toLocaleString("sv-SE", { timeZone: "America/New_York" }).slice(0, 16);

export async function topicsFor({ event, meeting }: MeetingRow): Promise<Topic[]> {
  if (meeting.kind !== "officers") return [];
  const today = clubToday();
  const all = await getDb().select({ id: meetings.id, date: clubItems.date, end: clubItems.endTime }).from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId))
    .where(and(eq(meetings.kind, "officers"), isNull(clubItems.runId), isNull(clubItems.deletedAt))).orderBy(desc(clubItems.date), sql`${clubItems.startTime} desc nulls last`);
  // Once the last one planned has passed, the list stays there until there's a next one.
  const takesOpen = !event.date || event.date >= today || (all[0]?.id === meeting.id);
  const found = await rows().where(and(isNull(meetingTopics.runId), kept, takesOpen ? or(open, eq(meetingTopics.meetingId, meeting.id)) : eq(meetingTopics.meetingId, meeting.id)))
    .orderBy(asc(meetingTopics.createdAt), asc(meetingTopics.id));
  return found.map((r) => {
    const { id, text, via, doneAt, createdAt } = r.topic, added = stamp(createdAt);
    // The last meeting before this one that it was already on the list for.
    const from = all.find((m) => m.id !== meeting.id && m.date && m.date < (event.date ?? "9999") && m.date < today && `${m.date} ${m.end ?? "23:59"}` >= added)?.date ?? null;
    return { id, text, by: topicBy(r), via, done: doneAt !== null, from };
  });
}

const officersOnly = (row: MeetingRow) => { if (row.meeting.kind !== "officers") throw new MeetingError("Only officer meetings have a list of things to talk about."); return row; };

type Where = { /** The meeting it was added on, for the Timeline. */ ref?: string; runId?: string | null; sourceIds?: string[] };
export async function addTopic(by: Actor, raw: string, { ref, runId = null, sourceIds = [] }: Where = {}, source?: (tx: Tx) => Promise<string>) {
  const text = tidy(raw, 500, "The topic");
  if (!text) throw new MeetingError("Say what there is to talk about.");
  noSecrets(text);
  await getDb().transaction(async (tx) => {
    const row = ref ? officersOnly(await hold(tx, ref)) : null;
    await tx.insert(meetingTopics).values({
      runId, text, actor: by.kind === "officer" ? "officer" : "agent", officerId: by.kind === "officer" ? by.id : null, via: by.kind === "officer" ? by.via : null, sourceIds: [...sourceIds, ...(source ? [await source(tx)] : [])],
    });
    if (row) await logActivity(tx, by, "changed", { itemId: row.event.id }, `to talk about: “${text}”`);
  });
}

async function own(tx: Tx, id: string) {
  const [topic] = await tx.select().from(meetingTopics).where(and(eq(meetingTopics.id, id), isNull(meetingTopics.runId), kept)).for("update");
  if (!topic) throw new MeetingError("That topic was removed.", "gone");
  return topic;
}

/** Files it under this meeting, or puts it back on the list. */
export const tickTopic = (ref: string, id: string, done: boolean) => getDb().transaction(async (tx) => {
  const { meeting } = officersOnly(await hold(tx, ref)), topic = await own(tx, id);
  // A second click, or one that lost to another meeting's.
  if (done === (topic.doneAt !== null)) return;
  await tx.update(meetingTopics).set(done ? { doneAt: new Date(), meetingId: meeting.id } : { doneAt: null, meetingId: null }).where(eq(meetingTopics.id, id));
});

export const removeTopic = (by: Actor, ref: string, id: string) => getDb().transaction(async (tx) => {
  const { event } = officersOnly(await hold(tx, ref)), topic = await own(tx, id);
  await tx.update(meetingTopics).set({ removedAt: new Date() }).where(eq(meetingTopics.id, id));
  await logActivity(tx, by, "changed", { itemId: event.id }, `no longer to talk about: “${topic.text}”`);
});
