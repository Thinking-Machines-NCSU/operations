import "server-only";
import { clubItems, meetings } from "@operations/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { MEETING_GUIDE } from "../meetings/guide";
import { meetingText, notReady, sameHeading, sectionsOf, versionOf } from "../meetings/plan";
import { addMeeting, changeBody, findMeeting, listMeetings, meetingTasks, nextMeeting, saveDetails, type MeetingRow, type NewMeeting } from "../meetings/store";
import { describeDraft, draftSummaries } from "../drafts/store";
import { recordingsOf, transcriptOf } from "../meetings/recordings";
import { addTopic, openTopics, tickTopic, topicsFor } from "../meetings/topics";
import { appUrl } from "../origin";
import type { AgentSession } from "./auth";
import { describeItem, ToolError, today, withWeekday } from "./read";
import { actor, noSecrets, saveWords, type Basis } from "./write";

// Meetings for officers' agents. They read one as text, page included, and change one section at a time.

const clock = () => new Date().toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
async function page(row: MeetingRow) {
  const { event, meeting } = row, tasks = (await meetingTasks([meeting.id]))(meeting.id);
  const [drafts, topics, recorded] = await Promise.all([draftSummaries(tasks.map((t) => t.id)), topicsFor(row), recordingsOf(meeting.id)]);
  const talk = meeting.kind === "officers" ? `To talk about:\n${topics.map((t) => `- [${t.done ? "x" : " "}] ${t.text} (${t.by}${t.via ? ` + ${t.via}` : ""}${t.from ? `, carried over from ${withWeekday(t.from)}` : ""}; id ${t.id})`).join("\n") || "(nothing yet)"}` : undefined;
  return `${meetingText(event, meeting, tasks.map((t) => ({ ...t, draft: drafts[t.id] && describeDraft(drafts[t.id]!) })), today(), talk)}${recorded.length ? `\n\nIt was recorded: read_transcript has what everyone said.${recorded.some((r) => r.live) ? " It's still going on." : ""}` : ""}\n\nPage: ${await appUrl(`/meetings/${event.ref}`)}`;
}

const MAX_TRANSCRIPT = 60_000;
const at = (ms: number) => { const s = Math.floor(ms / 1000), mm = String(Math.floor(s / 60) % 60), ss = String(s % 60).padStart(2, "0"); return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, "0")}:${ss}` : `${mm}:${ss}`; };
export async function readTranscript(ref: string, from: number) {
  const row = await findMeeting(ref);
  if (!row) throw new ToolError(`There's no meeting ${ref}.`);
  const recorded = await recordingsOf(row.meeting.id), said = await transcriptOf(recorded.map((r) => r.id));
  const lines = recorded.flatMap((r, i) => [...(recorded.length > 1 ? [`Recording ${i + 1}`] : []), ...said[r.id]!.map((l) => `[${at(l.at)}] ${l.speaker}: ${l.text}`)]);
  if (!lines.length) throw new ToolError(`${ref} has no transcript.`);
  let size = 0, to = from;
  while (to < lines.length && (size += lines[to]!.length + 1) <= MAX_TRANSCRIPT) to++;
  return [`What was said at ${ref} “${row.event.title}”, written out by a machine, so names and terms can be wrong.`, ...lines.slice(from, to), to < lines.length && `(There's more: read on with from ${to}.)`].filter(Boolean).join("\n");
}

/** What's on the list for the next officer meeting. */
export const topicLines = async () => (await openTopics()).map((t) => `- ${t.text} (${t.by}${t.via ? ` + ${t.via}` : ""})`).join("\n");

export async function newTopic(s: AgentSession, text: string, basis: Basis) {
  noSecrets(basis.said);
  await addTopic(actor(s), text, {}, (tx) => saveWords(tx, s, basis.said));
  return `Added to the list for the next officer meeting. It now has:\n${await topicLines()}`;
}
export async function tick(ref: string, topic: string, done: boolean) {
  await tickTopic(ref, topic, done);
  return `Saved.\n\n${await readMeeting(ref)}`;
}

async function must(ref: string) {
  const row = await findMeeting(ref);
  if (!row) throw new ToolError(`There's no meeting ${ref}. Use list_meetings. If ${ref} is an event without a plan, create_meeting can plan it.`);
  return row;
}

export async function meetingList(o: { from?: string; to?: string }) {
  const rows = await listMeetings(o), tasksOf = await meetingTasks(rows.map((r) => r.meeting.id)), day = today();
  return rows.map(({ event, meeting }) => {
    const missing = notReady(event, meeting, tasksOf(meeting.id), day);
    return `${event.ref} ${event.date ? withWeekday(event.date) : "no date"}: ${meeting.kind === "officers" ? "[officers] " : ""}${meeting.topic ?? event.title}${meeting.lead ? ` (${meeting.lead})` : ""}${missing.length ? `\n  Not ready: ${missing.join("; ")}` : ""}`;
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
  return `${describeItem(next.event)}${missing.length ? `\nNot ready: ${missing.join("; ")}` : next.meeting.kind === "officers" ? "\nIt's an officer meeting." : "\nEverything's ready."}\nread_meeting shows its tasks and page.`;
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

type NewText = (now: string) => string;
async function changePage(s: AgentSession, ref: string, change: NewText, { said }: Basis) {
  await must(ref);
  await changeBody(actor(s), ref, change);
  await keepWords(s, ref, said);
  return `Saved.\n\n${await readMeeting(ref)}`;
}

const BULLET = /^\s*([-*+]|\d+[.)])\s/;
/** Puts text after what's there. A list goes on without a gap. */
function after(old: string, more: string) {
  const start = old.trimEnd(), next = more.trim();
  return start ? `${start}${BULLET.test(start.split("\n").at(-1)!) && BULLET.test(next) ? "\n" : "\n\n"}${next}` : next;
}

/** Changes one section and leaves the rest as others wrote it. */
export const changeSection = (s: AgentSession, o: { ref: string; heading: string; text: string; version?: string }, basis: Basis) => changePage(s, o.ref, (now) => {
  const parts = sectionsOf(now), found = parts.filter((p) => p.heading && sameHeading(p.heading, o.heading));
  if (found.length > 1) throw new ToolError(`There are ${found.length} sections called “${o.heading}”. Use rewrite_meeting.`);
  // Agents often repeat the heading.
  const lines = o.text.trim().split("\n"), text = sameHeading(lines[0]!.replace(/^#{1,2}\s+/, ""), o.heading) && /^#/.test(lines[0]!) ? lines.slice(1).join("\n").trim() : o.text.trim();
  if (sectionsOf(text).some((p) => p.heading)) throw new ToolError("One section at a time: use ### for headings inside it.");
  if (!found[0]) return `${after(now, `## ${o.heading}\n\n${text}`)}\n`;
  if (versionOf(found[0].text) !== o.version) throw new ToolError(o.version ? "Someone changed that section since you read it, so nothing was saved. Read the meeting again." : "That section is there already. Pass its version from read_meeting to replace it, or use add_to_meeting.");
  return parts.map((p) => (p === found[0] ? `${p.text.split("\n")[0]}\n\n${text}\n${p === parts.at(-1) ? "" : "\n"}` : p.text)).join("");
}, basis);

/** Adds to the end of a section or the page. Nothing already there can be lost, so it needs no version. */
export const addToPage = (s: AgentSession, o: { ref: string; heading?: string; text: string }, basis: Basis) => changePage(s, o.ref, (now) => {
  if (!o.heading) return `${after(now, o.text)}\n`;
  const parts = sectionsOf(now), at = parts.findLastIndex((p) => p.heading && sameHeading(p.heading, o.heading!));
  if (at < 0) return `${after(now, `## ${o.heading}\n\n${o.text}`)}\n`;
  return parts.map((p, i) => (i === at ? `${after(p.text, o.text)}\n${i === parts.length - 1 ? "" : "\n"}` : p.text)).join("");
}, basis);

export async function rewritePage(s: AgentSession, ref: string, version: string, body: string, basis: Basis) {
  return changePage(s, ref, (now) => {
    if (versionOf(now) !== version) throw new ToolError("Someone changed the page since you read it, so nothing was saved. Read the meeting again.");
    return `${body.trim()}\n`;
  }, basis);
}

/** What the officer asked for joins the meeting's sources, as with any other change an agent makes. */
async function keepWords(s: AgentSession, ref: string, said: string) {
  await getDb().transaction(async (tx) => {
    const id = await saveWords(tx, s, said);
    await tx.update(clubItems).set({ sourceIds: sql`array_append(array_remove(${clubItems.sourceIds}, ${id}::uuid), ${id}::uuid)` }).where(and(isNull(clubItems.runId), eq(clubItems.ref, ref)));
  });
}

/** Meetings whose plan mentions any of the words. */
export async function searchMeetings(query: string) {
  const text = sql`to_tsvector('english', coalesce(${meetings.topic}, '') || ' ' || coalesce(${meetings.lead}, '') || ' ' || ${meetings.body})`;
  const words = sql`replace(plainto_tsquery('english', ${query})::text, '&', '|')::tsquery`;
  const rows = await getDb().select({ event: clubItems, topic: meetings.topic, part: sql<string>`ts_headline('english', ${meetings.body}, ${words}, 'StartSel="", StopSel="", MaxWords=40, MinWords=15')` })
    .from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId)).where(and(isNull(clubItems.deletedAt), sql`${text} @@ ${words}`)).orderBy(sql`ts_rank(${text}, ${words}) desc`).limit(4);
  return rows.map((r) => `${r.event.ref} [meeting] ${r.topic ?? r.event.title} (${r.event.date ? withWeekday(r.event.date) : "no date"}). Use read_meeting.${r.part ? `\n  ${r.part.replace(/\s+/g, " ")}` : ""}`);
}
