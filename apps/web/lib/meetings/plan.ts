import type { ClubItem, ClubRole, Meeting, MeetingKind } from "@operations/core";
import { createHash } from "node:crypto";
import { parseAgenda, type AgendaItem } from "../drive/agenda";
import { cells, plain } from "../drive/text";

// What a meeting's page means: its sections and agenda, what's missing, and what a meeting usually needs. Nothing here touches the database.

export type MeetingEvent = Pick<ClubItem, "ref" | "title" | "date" | "startTime" | "endTime" | "location">;
export type MeetingTask = Pick<ClubItem, "ref" | "title" | "assignee" | "role" | "date" | "done">;
type Plan = Pick<Meeting, "topic" | "lead" | "body"> & { kind?: MeetingKind };

/** Changes when the page does, so a save can tell that someone else got there first. */
export const versionOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 10);

/** What a new page starts as. */
export const STARTER = `## Agenda

| Time | Type | Description |
| --- | --- | --- |
|  |  |  |

## What we're covering

## Notes
`;

/** Officers' meetings have a list of things to talk about instead of an agenda. */
export const OFFICER_STARTER = "## Takeaways\n";

// --- Sections -------------------------------------------------------------------------------------

export type PageSection = { heading: string; /** With its heading line. */ text: string };

/** Splits a page at its "## " headings. What's above the first one has no heading. Joining the texts gives the page back. */
export function sectionsOf(body: string): PageSection[] {
  const out: PageSection[] = [{ heading: "", text: "" }];
  let fence = "";
  for (const line of body.split(/(?<=\n)/)) {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    const heading = fence ? null : /^#{1,2}\s+(.+?)\s*#*\s*$/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? "" : fence;
    if (heading) out.push({ heading: plain(heading), text: line });
    else out.at(-1)!.text += line;
  }
  return out.filter((s) => s.heading || s.text.trim());
}
export const sameHeading = (a: string, b: string) => plain(a).toLowerCase() === plain(b).toLowerCase();

/** The agenda: the section called that, or else the first table with times in it. */
export function agendaOf(body: string): AgendaItem[] {
  const own = sectionsOf(body).find((s) => /^(agenda|schedule|run of show)\b/i.test(s.heading));
  if (own) return parseAgenda(own.text);
  return tablesIn(body).map((t) => parseAgenda(t.text)).find((rows) => rows.some((r) => r.time)) ?? [];
}

function tablesIn(text: string) {
  const out: { text: string; from: number; to: number }[] = [];
  text.split("\n").forEach((line, i, lines) => {
    if (!line.trim().startsWith("|")) return;
    const last = out.at(-1);
    if (last && last.to === i) { last.text += `\n${line}`; last.to = i + 1; } else out.push({ text: lines[i]!, from: i, to: i + 1 });
  });
  return out;
}

/** A weekly plan from a club doc, tidied into a page: its timed table goes under "Agenda", and every other line is kept. */
export function pageFromDoc(text: string) {
  const lines = text.split("\n"), table = tablesIn(text).find((t) => parseAgenda(t.text).some((r) => r.time));
  const clean = (some: string[]) => some.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!table) return clean(lines);
  const rows = table.text.split("\n").filter((l) => !/^[\s|:-]+$/.test(l)).map((l) => cells(l).map((c) => c.replace(/\s*<br\s*\/?>\s*/gi, "; ")));
  // Docs put the week's name in a row of its own above the column names. The meeting has that already.
  while (rows.length > 1 && rows[0]!.filter(Boolean).length < 2) rows.shift();
  const width = Math.max(...rows.map((r) => r.length)), row = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
  const named = rows[0]!.some((c) => /^(times?|type|topic|item|activity|what)$/i.test(plain(c)));
  const head = named ? rows.shift()! : ["Time", "Type", "Description"];
  const before = clean(lines.slice(0, table.from)), after = clean(lines.slice(table.to));
  return [before, ["## Agenda", "", row(head), row(Array(width).fill("---")), ...rows.map(row)].join("\n"), after && (/^#{1,2}\s/.test(after) ? after : `## Notes\n\n${after}`)].filter(Boolean).join("\n\n");
}

// --- Getting ready --------------------------------------------------------------------------------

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

/** Ready to save. Work that should already have started is due today, not in the past. */
export const usualTasks = (date: string, today: string) => USUAL_TASKS.map(({ title, role, daysBefore }) => {
  const due = shift(date, -daysBefore);
  return { title: `${title} for the ${Number(date.slice(5, 7))}/${Number(date.slice(8))} meeting`, role, date: due < today && date >= today ? today : due };
});

/** What still has to happen, in plain words. A meeting that's over has nothing left to get ready. */
export function notReady(event: MeetingEvent, plan: Plan, tasks: MeetingTask[], today: string): string[] {
  if (plan.kind === "officers" || !event.date || event.date < today) return [];
  const open = tasks.filter((t) => !t.done), late = open.filter((t) => t.date && t.date < today), nobody = open.filter((t) => !t.assignee && !late.includes(t));
  const list = (some: MeetingTask[]) => (some.length > 3 ? `${some.length} tasks` : some.map((t) => t.title).join(", "));
  return [
    !plan.topic && "No topic yet",
    !plan.lead && "Nobody is leading it yet",
    !event.startTime && "No time set",
    !event.location && "No room set",
    !agendaOf(plan.body).length && "The agenda is empty",
    !tasks.length && "No tasks yet",
    late.length > 0 && `Late: ${list(late)}`,
    nobody.length > 0 && `Nobody has: ${list(nobody)}`,
  ].filter((s): s is string => Boolean(s));
}

// --- For agents -----------------------------------------------------------------------------------

const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

/** The whole meeting as text: what the app knows about it, then the page as it's written. */
export function meetingText(event: MeetingEvent, plan: Plan & Pick<Meeting, "docUrl">, tasks: (MeetingTask & { /** Like "email reply, waiting to be sent". */ draft?: string })[], today: string, topics?: string) {
  const time = event.startTime ? `${event.startTime}${event.endTime ? `-${event.endTime}` : ""}` : "time not set";
  const missing = notReady(event, plan, tasks, today), parts = sectionsOf(plan.body);
  return [
    [`${event.ref} ${plan.topic ?? event.title}`, plan.kind === "officers" && "An officer meeting", `Name on the calendar: ${event.title}`, `When: ${event.date ? `${weekday(event.date)} ${event.date}` : "date not set"}, ${time}`, `Where: ${event.location ?? "not set"}`, `Lead: ${plan.lead ?? "not set"}`, plan.docUrl && `Brought in from: ${plan.docUrl}`].filter(Boolean).join("\n"),
    topics,
    `${plan.kind === "officers" ? "Next steps, as tasks" : "Tasks"}:\n${tasks.map((t) => `- [${t.done ? "x" : " "}] ${t.ref} ${t.title} (${t.assignee ?? "nobody yet"})${t.date ? `, due ${weekday(t.date)} ${t.date}` : ""}${t.draft ? ` [${t.draft}]` : ""}`).join("\n") || "(none)"}`,
    missing.length > 0 && `Not ready:\n${missing.map((m) => `- ${m}`).join("\n")}`,
    `Versions, for changing it: whole page ${versionOf(plan.body)}${parts.filter((s) => s.heading).map((s) => `; “${s.heading}” ${versionOf(s.text)}`).join("")}`,
    `----- The page -----\n${plan.body || "(empty)"}\n----- End of the page -----`,
  ].filter(Boolean).join("\n\n");
}
