import type { AgendaRow, ClubItem, ClubRole, Meeting } from "@operations/core";
import { createHash } from "node:crypto";

// What a meeting's plan means: what's missing, what it usually needs, and how it reads as text. Nothing here touches the database.

export type MeetingEvent = Pick<ClubItem, "ref" | "title" | "date" | "startTime" | "endTime" | "location">;
export type MeetingTask = Pick<ClubItem, "ref" | "title" | "assignee" | "role" | "date" | "done">;
type Plan = Pick<Meeting, "topic" | "lead" | "agenda" | "notes">;

/** The usual work for a meeting. Due this many days before it, so it fits whatever day the meeting is on. From docs/club-handbook.md. */
export const USUAL_TASKS: { title: string; role: ClubRole; daysBefore: number }[] = [
  { title: "Book a room", role: "events", daysBefore: 14 },
  { title: "Make the Luma", role: "marketing", daysBefore: 7 },
  { title: "Make the flyer", role: "content_creator", daysBefore: 4 },
  { title: "Post on LinkedIn", role: "content_creator", daysBefore: 3 },
  { title: "Finish the topic's presentation", role: "researcher", daysBefore: 2 },
  { title: "Finish the meeting slides", role: "marketing", daysBefore: 2 },
  { title: "Announce it on Discord", role: "marketing", daysBefore: 2 },
  { title: "Bring food and materials", role: "events", daysBefore: 0 },
];

const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const shortDay = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;

/** Ready to save. Work that should already have started is due today, not in the past. */
export const usualTasks = (date: string, today: string) => USUAL_TASKS.map(({ title, role, daysBefore }) => {
  const due = shift(date, -daysBefore);
  return { title: `${title} for the ${shortDay(date)} meeting`, role, date: due < today && date >= today ? today : due };
});

/** What still has to happen, in plain words. A meeting that's over has nothing left to get ready. */
export function notReady(event: MeetingEvent, plan: Plan, tasks: MeetingTask[], today: string): string[] {
  if (!event.date || event.date < today) return [];
  const open = tasks.filter((t) => !t.done), late = open.filter((t) => t.date && t.date < today), nobody = open.filter((t) => !t.assignee && !late.includes(t));
  const list = (some: MeetingTask[]) => some.map((t) => t.title).join(", ");
  return [
    !plan.topic && "No topic yet",
    !plan.lead && "Nobody is leading it yet",
    !event.startTime && "No time set",
    !event.location && "No room set",
    !plan.agenda.length && "The agenda is empty",
    !tasks.length && "No tasks yet",
    late.length > 0 && `Late: ${list(late)}`,
    nobody.length > 0 && `Nobody has: ${list(nobody)}`,
  ].filter((s): s is string => Boolean(s));
}

/** Changes when that part does, so a save can tell that someone else got there first. */
export const versionOf = (part: unknown) => createHash("sha256").update(JSON.stringify(part)).digest("hex").slice(0, 8);
export const agendaVersion = (rows: AgendaRow[]) => versionOf(rows.map((r) => [r.time, r.title, r.detail, r.person]));

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** The whole meeting as one page of markdown, for agents to read. */
export function meetingMarkdown(event: MeetingEvent, plan: Plan & Pick<Meeting, "docUrl">, tasks: MeetingTask[], today: string) {
  const time = event.startTime ? `${event.startTime}${event.endTime ? `-${event.endTime}` : ""}` : "time not set";
  const missing = notReady(event, plan, tasks, today);
  return [
    `# ${event.ref} ${plan.topic ?? event.title}`,
    [`Calendar name: ${event.title}`, `When: ${event.date ? `${weekday(event.date)} ${event.date}` : "date not set"}, ${time}`, `Where: ${event.location ?? "not set"}`, `Lead: ${plan.lead ?? "not set"}`, plan.docUrl && `Brought in from: ${plan.docUrl}`].filter(Boolean).join("\n"),
    `## Agenda (version ${agendaVersion(plan.agenda)})\n${plan.agenda.map((r, i) => `${i + 1}. ${r.time ? `${r.time} ` : ""}${r.title}${r.person ? ` (${r.person})` : ""}${r.detail ? `: ${r.detail}` : ""}`).join("\n") || "(empty)"}`,
    `## Tasks\n${tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.ref} ${t.title} (${t.assignee ?? "nobody yet"})${t.date ? `, due ${weekday(t.date)} ${t.date}` : ""}`).join("\n") || "(none)"}`,
    missing.length > 0 && `## Not ready\n${missing.map((m) => `- ${m}`).join("\n")}`,
    `## Notes (version ${versionOf(plan.notes)})\n${plan.notes || "(empty)"}`,
  ].filter(Boolean).join("\n\n");
}
