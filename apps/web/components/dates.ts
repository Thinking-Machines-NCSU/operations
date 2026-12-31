// Club dates are Eastern "YYYY-MM-DD" strings. They're handled as UTC midnights, so daylight saving can't shift them.
const DAY_MS = 86_400_000;

/** How many days after today Home shows. */
export const WEEK_AHEAD = 14;

export const clubToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
/** The time in Raleigh as "18:30". */
export const clubTime = () => new Date().toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" });
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const format = (day: string, options: Intl.DateTimeFormatOptions) => new Date(day).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** "18:30" → "6:30 pm" */
export const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}${t.slice(3) === "00" ? "" : `:${t.slice(3)}`} ${Number(t.slice(0, 2)) < 12 ? "am" : "pm"}`;
export const timeRange = (start: string, end: string | null) => (end ? `${clock(start)} to ${clock(end)}` : clock(start));

/** Column heading in the week: Yesterday, Today, then "Thu 14". */
export function dayLabel(day: string, today: string) {
  const n = daysBetween(today, day);
  return n === -1 ? "Yesterday" : n === 0 ? "Today" : shortDay(day);
}
/** "Thu 14" */
export const shortDay = (day: string) => `${format(day, { weekday: "short" })} ${Number(day.slice(8))}`;
/** "Thu", 21, "Jan" */
export const dateParts = (day: string) => ({ weekday: format(day, { weekday: "short" }), number: Number(day.slice(8)), month: format(day, { month: "short" }) });
/** "Today", "Tomorrow", "In 12 days" */
export function daysAway(day: string, today: string) {
  const n = daysBetween(today, day);
  return n <= 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`;
}
/** A real date from an address, in this century. */
export const isDay = (s: string | undefined): s is string => /^20\d\d-\d\d-\d\d$/.test(s ?? "") && !Number.isNaN(Date.parse(s!)) && addDays(s!, 0) === s;
export const weekStart = (day: string) => addDays(day, -new Date(day).getUTCDay());
/** "January 10 to 16", "January 31 to February 6" */
export function weekTitle(start: string) {
  const end = addDays(start, 6);
  return `${format(start, { month: "long", day: "numeric" })} to ${start.slice(5, 7) === end.slice(5, 7) ? Number(end.slice(8)) : format(end, { month: "long", day: "numeric" })}`;
}
/** "Jan 4 to 10", "Dec 31 to Jan 2" */
export const spanTitle = (from: string, to: string) =>
  `${format(from, { month: "short", day: "numeric" })} to ${from.slice(5, 7) === to.slice(5, 7) ? Number(to.slice(8)) : format(to, { month: "short", day: "numeric" })}`;
export const monthTitle = (day: string) => format(day, { month: "long", year: "numeric" });
/** The month a number of months away, as "YYYY-MM". */
export const shiftMonth = (day: string, by: number) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 7);
export const longDay = (day: string) => format(day, { weekday: "long", month: "long", day: "numeric" });

/** When a task is due, as short as it can be said. */
export function dueLabel(day: string, today: string) {
  const n = daysBetween(today, day);
  if (n === 0) return "Today";
  if (n === 1) return "Tomorrow";
  if (n > 1 && n < 7) return format(day, { weekday: "short" });
  const date = format(day, { month: "short", day: "numeric", ...(Math.abs(n) < 180 ? {} : { year: "numeric" }) });
  return n < 0 ? `Late, ${date}` : date;
}

/** A due date as a big day number with a word above it, and the year below when it's far off. */
export function dayParts(day: string, today: string) {
  const n = daysBetween(today, day);
  const number = Number(day.slice(8)), month = format(day, { month: "short" });
  const year = Math.abs(n) < 180 ? "" : day.slice(0, 4);
  return { above: n === 0 ? "Today" : n > 0 && n < 7 ? format(day, { weekday: "short" }) : month, number, below: year };
}

/** "2:10 PM" → "2:10 pm", like the other times in the app. */
const lower = (s: string) => s.replace(/\s?([AP])M/, (_, h: string) => ` ${h.toLowerCase()}m`);

/** When something was posted, in Eastern time. */
export const postedAt = (d: Date | null) =>
  d ? lower(d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })) : "";

/** When something happened, for the timeline. */
export function activityTime(at: Date) {
  if (Date.now() - at.getTime() < 60_000) return "Just now";
  const day = at.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const n = daysBetween(day, clubToday());
  const time = lower(at.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }));
  return `${n === 0 ? "Today" : n === 1 ? "Yesterday" : format(day, { month: "short", day: "numeric" })}, ${time}`;
}

/** "Due tomorrow", "Was due Dec 27" */
export const dueWords = (date: string, today: string) =>
  dueLabel(date, today).replace(/^Late, /, "Was due ").replace(/^(?!Was due)(Today|Tomorrow)?/, (w) => `Due ${w.toLowerCase()}`);
