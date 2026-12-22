import type { Section } from "./text";

export type ScheduleEntry = { date: string; topic: string };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Month, day and (if written) year from "10/6", "1/21/2027", "Oct 6" or "October 6, 2026". */
export function parseMonthDay(s: string): { month: number; day: number; year?: number } | null {
  const n = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/.exec(s);
  const w = n ? null : /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i.exec(s);
  const month = n ? Number(n[1]) : w ? MONTHS.indexOf(w[1]!.toLowerCase()) + 1 : 0;
  const day = Number((n ?? w)?.[2] ?? 0);
  const y = (n ?? w)?.[3];
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { month, day, year: y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : undefined };
}

/** Docs write dates without a year. Use the one in the file name ("F26", "Spring 2027"), else the first after it was created. */
export function resolveDate(d: { month: number; day: number; year?: number }, file: { name: string; createdTime: Date }): string | null {
  const iso = (y: number) => `${y}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  let year = d.year;
  if (!year) {
    const named = /\b(?:f|s|fa|sp|fall|spring|summer)\s?'?(20\d{2}|\d{2})\b|\b(20\d{2})\b/i.exec(file.name.replace(/[()_-]/g, " "));
    const y = named?.[1] ?? named?.[2];
    if (y) year = y.length === 2 ? 2000 + Number(y) : Number(y);
    else {
      const earliest = new Date(file.createdTime.getTime() - 60 * 86_400_000).toISOString().slice(0, 10);
      year = file.createdTime.getUTCFullYear() - 1;
      while (iso(year) < earliest) year++;
    }
  }
  const key = iso(year);
  const real = new Date(`${key}T12:00:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().slice(0, 10) === key ? key : null;
}

/** Rows of a schedule table: a date in the first column, what's happening in the second. */
export function parseSchedule(section: Section, file: { name: string; createdTime: Date }): ScheduleEntry[] {
  if (!/schedule/i.test(section.heading)) return [];
  const clean = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*~`\\]/g, "").trim();
  const out: ScheduleEntry[] = [];
  for (const line of section.text.split("\n")) {
    if (!line.trim().startsWith("|")) continue;
    const [first = "", ...rest] = line.trim().replace(/^\||\|$/g, "").split("|").map(clean);
    // The cell is just a date, not a sentence that mentions one.
    const d = first.length <= 25 ? parseMonthDay(first) : null;
    const date = d && resolveDate(d, file);
    if (date) out.push({ date, topic: rest.filter(Boolean).join("; ").slice(0, 200) });
  }
  return out.length >= 3 ? out : [];
}
