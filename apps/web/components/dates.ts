// Club dates are Eastern "YYYY-MM-DD" strings. They're handled as UTC midnights, so daylight saving can't shift them.
const DAY_MS = 86_400_000;

export const clubToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
export const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const format = (day: string, options: Intl.DateTimeFormatOptions) => new Date(day).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

/** "18:30" → "6:30 pm" */
export const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}${t.slice(3) === "00" ? "" : `:${t.slice(3)}`} ${Number(t.slice(0, 2)) < 12 ? "am" : "pm"}`;
export const timeRange = (start: string, end: string | null) => (end ? `${clock(start)} to ${clock(end)}` : clock(start));

/** Column heading in the week: Yesterday, Today, then "Thu 14". */
export function dayLabel(day: string, today: string) {
  const n = daysBetween(today, day);
  return n === -1 ? "Yesterday" : n === 0 ? "Today" : `${format(day, { weekday: "short" })} ${Number(day.slice(8))}`;
}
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
