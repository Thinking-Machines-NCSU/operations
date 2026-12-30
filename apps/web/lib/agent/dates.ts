// Finds dates in text however they're written: 10/6, 10/06/26, Oct 6, October 6th, 2026-10-06, and in titles also 10-6 and 10.6.

export type Day = { month: number; day: number; year?: number };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ISO = /\b(20\d\d)[-_](\d{1,2})[-_](\d{1,2})(?!\d)/g;
const SLASHED = /(?<![\d/.$-])(\d{1,2})\/(\d{1,2})(?:\/(20\d\d|\d\d))?(?![\d/])/g;
const NAMED = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.? (\d{1,2})(?:st|nd|rd|th)?(?![\d:])(?:,? (20\d\d)\b)?/gi;
const DASHED = /(?<![\w/.$-])(\d{1,2})[-._](\d{1,2})(?:[-._](20\d\d|\d\d))?(?![\d/x%-]|\.\d)/g;

/** The dates, and the text without them. `title` also takes 10-6 and 10.6, which elsewhere are usually a range or a number. */
export function findDays(text: string, title = false) {
  const days: Day[] = [];
  const take = (month: string | number, day: string, year: string | undefined, all: string) => {
    const d = { month: Number(month), day: Number(day), year: year ? (year.length === 2 ? 2000 + Number(year) : Number(year)) : undefined };
    if (d.month < 1 || d.month > 12 || d.day < 1 || d.day > 31) return all;
    days.push(d);
    return " ";
  };
  let rest = text.replace(ISO, (all: string, y: string, m: string, d: string) => take(m, d, y, all))
    .replace(SLASHED, (all: string, m: string, d: string, y?: string) => take(m, d, y, all))
    .replace(NAMED, (all: string, m: string, d: string, y?: string) => take(MONTHS.indexOf(m.slice(0, 3).toLowerCase()) + 1, d, y, all));
  if (title) rest = rest.replace(DASHED, (all: string, m: string, d: string, y?: string) => take(m, d, y, all));
  return { days, rest: rest.replace(/\s+/g, " ").trim() };
}

/** As YYYY-MM-DD. Without a year, the one closest to `near`. */
export function nearest(d: Day, near: Date) {
  const iso = (y: number) => `${y}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  const y = near.getUTCFullYear();
  const off = (year: number) => Math.abs(Date.parse(`${iso(year)}T12:00:00Z`) - near.getTime());
  return iso(d.year ?? [y, y - 1, y + 1].sort((a, b) => off(a) - off(b))[0]!);
}
