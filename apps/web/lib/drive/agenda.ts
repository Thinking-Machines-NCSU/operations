import { cells, plain } from "./text";

export type AgendaItem = { time: string | null; /** Only if the plan gives one. */ end?: string | null; title: string; detail: string | null };

/** Crossed out means it's off the plan. Line breaks inside a table cell are written as <br>. */
const clean = (s: string) => plain(s.replace(/~~[^~]*~~/g, " ").replace(/<br\s*\/?>/gi, " ")).replace(/\s+/g, " ").trim();
const START = /^(\d{1,2}(?::\d{2})?)\s*(?:[ap]\.?m\.?)?\s*(?:$|[-–—]|to\b)/i;
const END = /(?:-|–|—|to)\s*(\d{1,2}(?::\d{2})?)/i;
const TIME = /^times?$/i, TITLE = /^(type|topic|item|activity|agenda|what)$/i, DETAIL = /^(description|details?|notes?)$/i;

/**
 * What a meeting's plan says will happen, in order. Plans are usually a table with a Time, Type and Description column.
 * Otherwise it's the plan's bulleted or numbered list. Rows that aren't filled in yet are left out.
 */
export function parseAgenda(text: string): AgendaItem[] {
  const lines = text.split("\n");
  const rows = lines.filter((l) => l.trim().startsWith("|") && !/^[\s|:-]+$/.test(l)).map((l) => cells(l).map(clean));
  const head = rows.findIndex((r) => r.some((c) => TIME.test(c) || TITLE.test(c)));
  const column = (name: RegExp, otherwise: number) => (head < 0 ? otherwise : rows[head]!.findIndex((c) => name.test(c)));
  const time = column(TIME, 0), title = column(TITLE, 1), detail = column(DETAIL, 2);
  const planned = rows.slice(head + 1)
    .map((r) => ({ time: START.exec(r[time] ?? "")?.[1] ?? null, end: END.exec(r[time] ?? "")?.[1] ?? null, title: r[title] ?? "", detail: r[detail] ?? "" }))
    // Without column names, only rows that start with a time are surely part of it.
    .filter((r) => (r.title || r.detail) && (head >= 0 || r.time));
  if (planned.length) return planned.map((r) => ({ time: r.time, end: r.end, title: r.title || r.detail, detail: (r.title && r.detail) || null }));
  return lines.flatMap((l) => /^(?:[-*+]|\d+[.)])\s+(?:\[[ x]\]\s*)?(.+)$/i.exec(l)?.[1] ?? [])
    .map((l) => ({ time: null, title: clean(l), detail: null })).filter((i) => i.title);
}
