import { addDays, isDay, longDay, monthTitle, shiftMonth, weekStart, weekTitle } from "./dates";

export type View = "month" | "week" | "day";
/** Everything the page shows is in its address. `all` shows a phone the weeks already past. */
export type Place = { view: View; date: string; all?: boolean; item?: string };

export function href({ view, date, all, item }: Place) {
  const q = new URLSearchParams({ view, date });
  if (all) q.set("all", "1");
  if (item) q.set("item", item);
  return `/calendar?${q}`;
}

export const titleOf = (view: View, date: string, today: string) => {
  const year = date.slice(0, 4) === today.slice(0, 4) ? "" : `, ${date.slice(0, 4)}`;
  return view === "month" ? monthTitle(date) : view === "week" ? weekTitle(weekStart(date)) + year : longDay(date) + year;
};
/** A month opens into weeks, and a week into days. */
export const above = ({ view, date }: Place): Place | null => (view === "month" ? null : { view: view === "day" ? "week" : "month", date });
export const step = ({ view, date }: Place, by: number) => (view === "month" ? `${shiftMonth(date, by)}-01` : addDays(date, view === "week" ? 7 * by : by));

/** Every day in view: whole weeks for a month. */
export function daysIn({ view, date }: Place) {
  if (view === "day") return [date];
  const first = weekStart(view === "month" ? `${date.slice(0, 7)}-01` : date);
  const days: string[] = [];
  while (days.length < 7 || (view === "month" && (days.length % 7 || addDays(days.at(-1)!, 1).slice(0, 7) === date.slice(0, 7)))) days.push(addDays(first, days.length));
  return days;
}

/** Reads an address, forgiving anything odd in it. */
export const readPlace = (get: (key: string) => string | null | undefined, today: string): Place => {
  const view = get("view"), date = get("date") ?? undefined;
  return { view: view === "week" || view === "day" ? view : "month", date: isDay(date) ? date : today, all: get("all") === "1" };
};

/** The days loaded with a place: its month and the ones on either side, so moving around doesn't wait for the server. */
export function loadedAround(date: string) {
  const month = (by: number) => daysIn({ view: "month", date: `${shiftMonth(date, by)}-01` });
  return { from: month(-1)[0]!, to: month(1).at(-1)! };
}
export type Loaded = ReturnType<typeof loadedAround>;
export const covers = (loaded: Loaded, place: Place) => {
  const days = daysIn(place);
  return days[0]! >= loaded.from && days.at(-1)! <= loaded.to;
};
