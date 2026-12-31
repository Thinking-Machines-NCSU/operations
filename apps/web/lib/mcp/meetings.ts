import "server-only";
import { clubItems, meetings, type AgendaRow } from "@operations/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { MEETING_GUIDE } from "../meetings/guide";
import { meetingMarkdown, notReady } from "../meetings/plan";
import { addMeeting, findMeeting, listMeetings, meetingTasks, nextMeeting, saveAgenda, saveDetails, saveNotes, type MeetingRow, type NewMeeting } from "../meetings/store";
import { appUrl } from "../origin";
import type { AgentSession } from "./auth";
import { describeItem, ToolError, today, withWeekday } from "./read";
import { actor, saveWords, type Basis } from "./write";

// Meetings for officers' agents. They read one as a single page of markdown and change one part at a time.

const clock = () => new Date().toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
const page = async ({ event, meeting }: MeetingRow) => `${meetingMarkdown(event, meeting, (await meetingTasks([meeting.id]))(meeting.id), today())}\n\nPage: ${await appUrl(`/meetings/${event.ref}`)}`;

async function must(ref: string) {
  const row = await findMeeting(ref);
  if (!row) throw new ToolError(`There's no meeting ${ref}. Use list_meetings. If ${ref} is an event without a plan, create_meeting can plan it.`);
  return row;
}

export async function meetingList(o: { from?: string; to?: string }) {
  const rows = await listMeetings(o), tasksOf = await meetingTasks(rows.map((r) => r.meeting.id)), day = today();
  return rows.map(({ event, meeting }) => {
    const missing = notReady(event, meeting, tasksOf(meeting.id), day);
    return `${event.ref} ${event.date ? withWeekday(event.date) : "no date"}: ${meeting.topic ?? event.title}${meeting.lead ? ` (${meeting.lead})` : ""}${missing.length ? `\n  Not ready: ${missing.join("; ")}` : ""}`;
  }).join("\n") || "No meetings planned here. The club docs may have a schedule: search for it.";
}

export async function readMeeting(ref?: string) {
  if (ref) return page(await must(ref));
  const next = await nextMeeting(today(), clock());
  return next ? page(next) : "There's no meeting coming up here.";
}

/** One line for the overview. */
export async function nextMeetingLine() {
  const next = await nextMeeting(today(), clock());
  if (!next) return null;
  const missing = notReady(next.event, next.meeting, (await meetingTasks([next.meeting.id]))(next.meeting.id), today());
  return `${describeItem(next.event)}${missing.length ? `\nNot ready: ${missing.join("; ")}` : "\nEverything's ready."}\nread_meeting shows its agenda, tasks and notes.`;
}

export async function planMeeting(s: AgentSession, m: Omit<NewMeeting, "calendar" | "today" | "eventRef">, event: string | undefined, basis: Basis) {
  if (!event) {
    const that = await getDb().select({ item: clubItems, plan: meetings.id }).from(clubItems).leftJoin(meetings, eq(meetings.itemId, clubItems.id))
      .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), eq(clubItems.kind, "event"), eq(clubItems.date, m.date))).orderBy(asc(clubItems.startTime));
    if (that.length) throw new ToolError(`Not added yet. That day already has:\n${that.map((t) => `${describeItem(t.item)}${t.plan ? " (already planned: change that one instead)" : ""}`).join("\n")}\nIf one of them is this meeting, pass its ref as event. If not, pass event: "new".`);
  }
  const ref = await addMeeting(actor(s), { ...m, eventRef: event === "new" ? undefined : event, calendar: "officers", today: today() }, (tx) => saveWords(tx, s, basis.said));
  return `Added ${ref} as a meeting.\n\n${await readMeeting(ref)}\n\n---\n${MEETING_GUIDE}`;
}

export async function changeMeeting(s: AgentSession, ref: string, fields: Parameters<typeof saveDetails>[2], basis: Basis) {
  await must(ref);
  if (Object.values(fields).every((v) => v === undefined)) throw new ToolError("Nothing to change.");
  const did = await saveDetails(actor(s), ref, fields, (tx) => saveWords(tx, s, basis.said));
  return [
    `Saved.\n\n${await readMeeting(ref)}`,
    did.moved && did.openTasks > 0 && `The meeting moved, but its ${did.openTasks} open task${did.openTasks === 1 ? " keeps its" : "s keep their"} due date${did.openTasks === 1 ? "" : "s"}. Ask the officer if those should move too.`,
    did.onMembersCalendar && "It's on the members' calendar, so members will see the change.",
  ].filter(Boolean).join("\n\n");
}

export async function changeAgenda(s: AgentSession, ref: string, version: string, rows: Partial<AgendaRow>[], basis: Basis) {
  await must(ref);
  await saveAgenda(actor(s), ref, version, rows);
  await keepWords(s, ref, basis);
  return `Saved.\n\n${await readMeeting(ref)}`;
}

export async function changeNotes(s: AgentSession, ref: string, text: string, version: string | undefined, basis: Basis) {
  await must(ref);
  await saveNotes(actor(s), ref, text, version ? { version } : "add");
  await keepWords(s, ref, basis);
  return `Saved.\n\n${await readMeeting(ref)}`;
}

/** What the officer asked for joins the meeting's sources, as with any other change an agent makes. */
async function keepWords(s: AgentSession, ref: string, { said }: Basis) {
  await getDb().transaction(async (tx) => {
    const id = await saveWords(tx, s, said);
    await tx.update(clubItems).set({ sourceIds: sql`array_append(array_remove(${clubItems.sourceIds}, ${id}::uuid), ${id}::uuid)` }).where(and(isNull(clubItems.runId), eq(clubItems.ref, ref)));
  });
}

/** Meetings whose plan mentions any of the words. */
export async function searchMeetings(query: string) {
  const text = sql`to_tsvector('english', coalesce(${meetings.topic}, '') || ' ' || coalesce(${meetings.lead}, '') || ' ' || ${meetings.agenda}::text || ' ' || ${meetings.notes})`;
  const words = sql`replace(plainto_tsquery('english', ${query})::text, '&', '|')::tsquery`;
  const rows = await getDb().select({ event: clubItems, topic: meetings.topic, part: sql<string>`ts_headline('english', ${meetings.notes}, ${words}, 'StartSel="", StopSel="", MaxWords=40, MinWords=15')` })
    .from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId)).where(and(isNull(clubItems.deletedAt), sql`${text} @@ ${words}`)).orderBy(sql`ts_rank(${text}, ${words}) desc`).limit(4);
  return rows.map((r) => `${r.event.ref} [meeting] ${r.topic ?? r.event.title} (${r.event.date ? withWeekday(r.event.date) : "no date"}). Use read_meeting.${r.part ? `\n  ${r.part.replace(/\s+/g, " ")}` : ""}`);
}
