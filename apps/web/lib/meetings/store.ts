import "server-only";
import { clubItems, meetingEdits, meetings, officers, type ClubItem, type Meeting, type MeetingDetails, type MeetingKind, type MeetingPart } from "@operations/core";
import { and, asc, desc, eq, getTableColumns, gt, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { logActivity, saveChange, saveNew, type Actor, type Tx } from "../activity";
import { Problem, type ProblemCode } from "../answer";
import { getDb } from "../db";
import { removeSecrets } from "../private";
import { OFFICER_STARTER, STARTER, usualTasks, versionOf } from "./plan";

// Reads and changes meetings. The page and officers' agents both go through here, so both get the same checks, history and undo.

export type MeetingProblem = ProblemCode;
/** Something the officer or their agent can fix. The message is shown to them. */
export class MeetingError extends Problem</** The page as it is now. */ { body: string; version: string }> {}
export type MeetingRow = { event: ClubItem; meeting: Meeting };
type By = Extract<Actor, { kind: "officer" }>;

const own = and(isNull(clubItems.runId), isNull(clubItems.deletedAt), eq(clubItems.kind, "event"));
const rows = () => getDb().select({ event: clubItems, meeting: meetings }).from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId));

export const listMeetings = (o: { from?: string; to?: string } = {}): Promise<MeetingRow[]> =>
  rows().where(and(own, o.from ? gte(clubItems.date, o.from) : undefined, o.to ? lte(clubItems.date, o.to) : undefined)).orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`);

/** By the event's ref (e12) or its id. */
const called = (ref: string) => (/^[0-9a-f-]{36}$/.test(ref) ? eq(clubItems.id, ref) : eq(clubItems.ref, ref));
export async function findMeeting(ref: string): Promise<MeetingRow | null> {
  const [row] = await rows().where(and(own, called(ref)));
  return row ?? null;
}
/** The next one that isn't over. `now` is HH:MM. */
export async function nextMeeting(today: string, now: string): Promise<MeetingRow | null> {
  const [row] = await rows().where(and(own, or(gt(clubItems.date, today), and(eq(clubItems.date, today), or(isNull(clubItems.endTime), gt(clubItems.endTime, now))))))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`).limit(1);
  return row ?? null;
}

/** Each meeting's tasks, open ones first. */
export async function meetingTasks(ids: string[]) {
  const found = ids.length ? await getDb().select().from(clubItems)
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), eq(clubItems.kind, "task"), inArray(clubItems.meetingId, ids)))
    .orderBy(asc(clubItems.done), sql`${clubItems.date} asc nulls last`, asc(clubItems.createdAt)) : [];
  return (id: string) => found.filter((t) => t.meetingId === id);
}

export const meetingHistory = (meetingId: string) =>
  getDb().select({ ...getTableColumns(meetingEdits), who: officers.name }).from(meetingEdits).leftJoin(officers, eq(officers.id, meetingEdits.officerId))
    .where(eq(meetingEdits.meetingId, meetingId)).orderBy(desc(meetingEdits.at), desc(meetingEdits.id)).limit(50);

const MAX_BODY = 60_000;
export const tidy = (s: string | null | undefined, max: number, what: string) => {
  const t = s?.replace(/\s+/g, " ").trim() || null;
  if (t && t.length > max) throw new MeetingError(`${what} is too long (${max} characters at most).`);
  return t;
};
export function noSecrets(...texts: (string | null | undefined)[]) {
  if (texts.some((t) => t && removeSecrets(t) !== t)) throw new MeetingError("Not saved: that looks like it has a password, code, key or sign-in link in it. Take that part out to save the rest.", "secret");
}
/** Only line endings are touched: anything else would move the text under someone who's typing. */
function checkBody(s: string) {
  const body = s.replace(/\r\n?/g, "\n");
  if (body.length > MAX_BODY) throw new MeetingError("The page is too long. Put some of it in a club doc and link it.");
  noSecrets(body);
  return body;
}

/** The meeting as it is now, held until the change is saved. */
export async function hold(tx: Tx, ref: string): Promise<MeetingRow> {
  const [event] = await tx.select().from(clubItems).where(and(own, called(ref))).for("update");
  const [meeting] = event ? await tx.select().from(meetings).where(eq(meetings.itemId, event.id)).for("update") : [];
  if (!event || !meeting) throw new MeetingError(`There's no meeting ${ref}. It may have been deleted.`, "gone");
  return { event, meeting };
}
/** Autosave writes every few seconds. One person's saves this close together are one change in the history. */
const ONE_EDIT_MS = 10 * 60_000;

async function savePart(tx: Tx, by: By, { event, meeting }: MeetingRow, part: MeetingPart, set: Partial<Pick<Meeting, "topic" | "lead" | "body">>) {
  const now = new Date();
  await tx.update(meetings).set({ ...set, updatedAt: now }).where(eq(meetings.id, meeting.id));
  const [last] = await tx.select().from(meetingEdits).where(eq(meetingEdits.meetingId, meeting.id)).orderBy(desc(meetingEdits.at), desc(meetingEdits.id)).limit(1);
  // It already holds how things were before they started, and the Timeline has it.
  if (last && last.part === part && last.officerId === by.id && last.via === (by.via ?? null) && now.getTime() - last.at.getTime() < ONE_EDIT_MS) return;
  await tx.insert(meetingEdits).values({ meetingId: meeting.id, officerId: by.id, via: by.via, part, before: part === "details" ? { topic: meeting.topic, lead: meeting.lead } : meeting.body, at: now });
  await logActivity(tx, by, "changed", { itemId: event.id }, part === "details" ? "topic or lead updated" : "page updated");
}

/** Meetings are named after their topic unless someone named them. */
const nameFor = (topic: string, kind: MeetingKind) => `${kind === "officers" ? "Officer meeting" : "Meeting"}: ${topic}`;

export type EventFields = Partial<Pick<ClubItem, "title" | "date" | "startTime" | "endTime" | "location">>;
function checkTimes(e: Pick<ClubItem, "startTime" | "endTime">) {
  if (e.endTime && !e.startTime) throw new MeetingError("An end time needs a start time.");
  if (e.endTime && e.startTime && e.endTime <= e.startTime) throw new MeetingError("The meeting ends before it starts.");
}

/** Its topic, lead, day, time or place. Only what's given changes; null clears it. `sourceId` is where an agent's officer asked for it. */
export async function saveDetails(by: By, ref: string, given: Partial<MeetingDetails> & EventFields, sourceId?: (tx: Tx) => Promise<string>) {
  noSecrets(given.topic, given.lead, given.title, given.location);
  return getDb().transaction(async (tx) => {
    const row = await hold(tx, ref), { event, meeting } = row;
    const topic = given.topic === undefined ? meeting.topic : tidy(given.topic, 200, "The topic"), lead = given.lead === undefined ? meeting.lead : tidy(given.lead, 200, "The lead");
    const { title, date, startTime, endTime, location } = given;
    const set: EventFields = Object.fromEntries(Object.entries({ title, date, startTime, endTime, location: location === undefined ? undefined : tidy(location, 200, "The room") }).filter(([k, v]) => v !== undefined && v !== event[k as keyof EventFields]));
    if (set.title === undefined && topic && topic !== meeting.topic && event.title === nameFor(meeting.topic ?? "", meeting.kind)) set.title = nameFor(topic, meeting.kind);
    if (set.startTime === null && endTime === undefined) set.endTime = null;
    checkTimes({ ...event, ...set });
    if (topic !== meeting.topic || lead !== meeting.lead) await savePart(tx, by, row, "details", { topic, lead });
    const sourceIds = sourceId ? [...new Set([...event.sourceIds, await sourceId(tx)])] : event.sourceIds;
    if (Object.keys(set).length) await saveChange(tx, by, event, { ...set, sourceIds });
    // Tasks keep their own due dates, so say when that needs a look.
    const [left] = set.date ? await tx.select({ n: sql<number>`count(*)::int` }).from(clubItems).where(and(eq(clubItems.meetingId, meeting.id), eq(clubItems.done, false), isNull(clubItems.deletedAt))) : [];
    return { moved: Boolean(set.date), openTasks: left?.n ?? 0, onMembersCalendar: event.calendar === "members" && Object.keys(set).length > 0 };
  });
}

/** Saves the page if it's still the version they started from. Returns the new version. */
export const saveBody = (by: By, ref: string, version: string, body: string) => changeBody(by, ref, (now) => {
  // Their own save that got through although they never heard back.
  if (now !== body && versionOf(now) !== version) throw new MeetingError("Someone else changed this page since you opened it.", "changed", { body: now, version: versionOf(now) });
  return body;
});

/** Works out the new page from how it is now, so nobody's words can be lost in between. */
export async function changeBody(by: By, ref: string, change: (now: string) => string) {
  return getDb().transaction(async (tx) => {
    const row = await hold(tx, ref), body = checkBody(change(row.meeting.body));
    if (body !== row.meeting.body) await savePart(tx, by, row, "body", { body });
    return versionOf(body);
  });
}

/** Puts one part back to how it was before an edit. That's an edit too, so it can be undone as well. */
export async function putBack(by: By, ref: string, editId: string) {
  await getDb().transaction(async (tx) => {
    const row = await hold(tx, ref);
    const [edit] = await tx.select().from(meetingEdits).where(and(eq(meetingEdits.id, editId), eq(meetingEdits.meetingId, row.meeting.id)));
    if (!edit) throw new MeetingError("That change isn't part of this meeting.");
    await savePart(tx, by, row, edit.part, edit.part === "details" ? (edit.before as MeetingDetails) : { body: edit.before as string });
  });
}

/** Refs are counted, so two people adding at once take turns. Call it inside the transaction that saves the item. */
export async function nextRef(tx: Tx, kind: "task" | "event" | "memory") {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('club_items:ref'))`);
  const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(clubItems).where(and(isNull(clubItems.runId), eq(clubItems.kind, kind)));
  return { ref: (plus = 1) => `${{ task: "t", event: "e", memory: "f" }[kind]}${count!.n + plus}` };
}

export type NewMeeting = EventFields & Partial<MeetingDetails> & {
  date: string;
  /** members if left out. An officers' one never gets the usual tasks. */
  kind?: MeetingKind;
  /** The event it's for. Without one, a new event is added. */
  eventRef?: string;
  calendar: ClubItem["calendar"];
  /** The page, in markdown. */
  body?: string; docUrl?: string | null; withTasks: boolean; today: string;
};

/** Plans a meeting: for an event that's already there, or a new one. */
export async function addMeeting(by: By, m: NewMeeting, sourceId?: (tx: Tx) => Promise<string>, inside?: Tx): Promise<string> {
  const topic = tidy(m.topic, 200, "The topic"), lead = tidy(m.lead, 200, "The lead"), location = tidy(m.location, 200, "The room"), kind = m.kind ?? "members", body = checkBody(m.body ?? (kind === "officers" ? OFFICER_STARTER : STARTER));
  noSecrets(topic, lead, m.title, location);
  const work = async (tx: Tx) => {
    const refs = await nextRef(tx, "event"), source = sourceId ? [await sourceId(tx)] : [];
    let event: ClubItem | undefined;
    if (m.eventRef) {
      [event] = await tx.select().from(clubItems).where(and(own, called(m.eventRef))).for("update");
      if (!event) throw new MeetingError(`There's no event ${m.eventRef}.`);
      const [taken] = await tx.select({ id: meetings.id }).from(meetings).where(eq(meetings.itemId, event.id));
      if (taken) throw new MeetingError(`${m.eventRef} already has a meeting plan.`);
      const set = Object.fromEntries(Object.entries({ date: m.date, startTime: m.startTime, endTime: m.endTime, location: location ?? undefined }).filter(([k, v]) => v !== undefined && v !== event![k as keyof EventFields]));
      checkTimes({ ...event, ...set });
      if (Object.keys(set).length || source.length) event = (await saveChange(tx, by, event, { ...set, sourceIds: [...new Set([...event.sourceIds, ...source])] }))!;
    } else {
      checkTimes({ startTime: m.startTime ?? null, endTime: m.endTime ?? null });
      event = await saveNew(tx, by, { kind: "event", ref: refs.ref(), title: m.title ?? (topic ? nameFor(topic, kind) : kind === "officers" ? "Officer meeting" : "Club meeting"), date: m.date, startTime: m.startTime, endTime: m.endTime, location, calendar: m.calendar, sourceIds: source });
    }
    const [meeting] = await tx.insert(meetings).values({ itemId: event.id, kind, topic, lead, body, docUrl: m.docUrl }).returning();
    if (m.withTasks && kind === "members") await saveUsualTasks(tx, by, { event, meeting: meeting! }, m.today, source);
    return event.ref;
  };
  return inside ? work(inside) : getDb().transaction(work);
}

async function saveUsualTasks(tx: Tx, by: By, { event, meeting }: MeetingRow, today: string, sourceIds: string[]) {
  const refs = await nextRef(tx, "task");
  let n = 0;
  for (const t of usualTasks(event.date!, today)) await saveNew(tx, by, { ...t, kind: "task", ref: refs.ref(++n), meetingId: meeting.id, sourceIds });
}

/** The usual tasks, for a meeting that has none. */
export async function addUsualTasks(by: By, ref: string, today: string) {
  await getDb().transaction(async (tx) => {
    const row = await hold(tx, ref);
    if (row.meeting.kind === "officers") throw new MeetingError("Officer meetings don't have the usual tasks.");
    const [there] = await tx.select({ id: clubItems.id }).from(clubItems).where(and(eq(clubItems.meetingId, row.meeting.id), isNull(clubItems.deletedAt))).limit(1);
    // A second click.
    if (!there && row.event.date) await saveUsualTasks(tx, by, row, today, []);
  });
}

export async function addTask(by: By, ref: string, t: { title: string; assignee?: string | null; date?: string | null }) {
  const title = tidy(t.title, 300, "The task"), assignee = tidy(t.assignee, 200, "The name");
  if (!title) throw new MeetingError("A task needs a title.");
  noSecrets(title, assignee);
  await getDb().transaction(async (tx) => {
    const { meeting } = await hold(tx, ref);
    await saveNew(tx, by, { kind: "task", ref: (await nextRef(tx, "task")).ref(), title, assignee, date: t.date, meetingId: meeting.id });
  });
}
