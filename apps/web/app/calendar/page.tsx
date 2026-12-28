import { calendarEvents, clubItems, type ClubItem } from "@operations/core";
import { and, asc, between, eq, isNull, or, sql } from "drizzle-orm";
import Link from "next/link";
import type { ReactNode } from "react";
import { addDays, clock, clubToday, isDay, longDay, monthTitle, shiftMonth, shortDay, timeRange, weekStart, weekTitle } from "@/components/dates";
import { GoBack } from "@/components/go-back";
import { ItemSidebar } from "@/components/item-sidebar";
import { findItem, sourcesOf } from "@/components/open-item";
import { ROLE_LABELS } from "@/components/roles";
import { RowStatus } from "@/components/row-status";
import { Sharing } from "@/components/sharing";
import { requireOfficer } from "@/lib/auth";
import { calendarState, publishFrom } from "@/lib/calendar/sync";
import { getDb } from "@/lib/db";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The script checks every 5 minutes. */
const QUIET_TOO_LONG_MS = 20 * 60_000;
/** What fits in a month square. The rest is behind "2 more". */
const TASKS_SHOWN = 2, EVENTS_SHOWN = 2;

type View = "month" | "week" | "day";
/** Everything the page shows is in its address. `all` shows a phone the weeks already past. */
type Place = { view: View; date: string; all?: boolean; item?: string };

function href({ view, date, all, item }: Place) {
  const q = new URLSearchParams({ view, date });
  if (all) q.set("all", "1");
  if (item) q.set("item", item);
  return `/calendar?${q}`;
}

const titleOf = (view: View, date: string, today: string) => {
  const year = date.slice(0, 4) === today.slice(0, 4) ? "" : `, ${date.slice(0, 4)}`;
  return view === "month" ? monthTitle(date) : view === "week" ? weekTitle(weekStart(date)) + year : longDay(date) + year;
};
/** A month opens into weeks, and a week into days. */
const above = ({ view, date }: Place): Place | null => (view === "month" ? null : { view: view === "day" ? "week" : "month", date });
const step = ({ view, date }: Place, by: number) => (view === "month" ? `${shiftMonth(date, by)}-01` : addDays(date, view === "week" ? 7 * by : by));

/** Every day in view: whole weeks for a month. */
function daysIn({ view, date }: Place) {
  if (view === "day") return [date];
  const first = weekStart(view === "month" ? `${date.slice(0, 7)}-01` : date);
  const days: string[] = [];
  while (days.length < 7 || (view === "month" && (days.length % 7 || addDays(days.at(-1)!, 1).slice(0, 7) === date.slice(0, 7)))) days.push(addDays(first, days.length));
  return days;
}

const Arrow = ({ d }: { d: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const LEFT = "M15 5l-7 7 7 7", RIGHT = "M9 5l7 7-7 7", BACK = "M19 12H5M11 6l-6 6 6 6";

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; all?: string; item?: string }> }) {
  await requireOfficer();
  const params = await searchParams;
  const today = clubToday();
  const view: View = params.view === "week" || params.view === "day" ? params.view : "month";
  const place: Place = { view, date: isDay(params.date) ? params.date : today, all: params.all === "1" };
  const days = daysIn(place);
  const month = place.date.slice(0, 7);
  const [items, google] = await Promise.all([
    getDb().select().from(clubItems)
      .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), between(clubItems.date, days[0]!, days.at(-1)!), or(eq(clubItems.kind, "event"), and(eq(clubItems.kind, "task"), eq(clubItems.done, false)))))
      .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt), asc(clubItems.id)),
    calendarState(),
  ]);
  const quiet = !google.lastCheck || Date.now() - google.lastCheck.getTime() > QUIET_TOO_LONG_MS;
  const open = items.find((i) => i.id === params.item) ?? (await findItem(params.item));

  /** What Google Calendar still has to do about the open event. */
  async function sharingStatus(event: ClubItem) {
    const [link] = await getDb().select().from(calendarEvents).where(eq(calendarEvents.itemId, event.id));
    const there = link && !link.gone;
    if (event.calendar ? there && link.calendarId === google.ids[event.calendar] : !there) return null;
    if (event.calendar && !link && event.date && event.date < publishFrom()) return "Too old to add to Google Calendar.";
    if (quiet) return "Google Calendar will change once it's checking in again.";
    return event.calendar ? "Shows up on Google Calendar within about 5 minutes." : "Coming off Google Calendar within about 5 minutes.";
  }
  const [sources, status] = open ? await Promise.all([sourcesOf(open), open.kind === "event" ? sharingStatus(open) : null]) : [[], null];

  const linkTo = (item: ClubItem) => ({
    href: href({ ...place, item: item.id === open?.id ? undefined : item.id }), scroll: false, id: `item-${item.id}`, "aria-current": item.id === open?.id ? ("true" as const) : undefined,
  });
  const chip = (item: ClubItem, extra = false) => (
    <Link key={item.id} {...linkTo(item)} title={item.title} className={`${item.kind === "task" ? "cal-task" : "cal-event"}${item.role ? ` role-${item.role}` : ""}${extra ? " extra" : ""}`}>
      <span className="cal-name">{item.title}</span>
      {item.kind === "event" && item.startTime && <span>{view === "week" ? timeRange(item.startTime, item.endTime) : clock(item.startTime)}</span>}
      {item.kind === "event" && view === "week" && item.location && <span>{item.location}</span>}
      <RowStatus />
    </Link>
  );
  const on = (day: string) => {
    const list = items.filter((i) => i.date === day);
    return { tasks: list.filter((i) => i.kind === "task"), events: list.filter((i) => i.kind === "event") };
  };

  /** The date keeps to this month, so going back returns here. */
  const weekHref = (day: string) => href({ view: "week", date: days.find((d) => weekStart(d) === weekStart(day) && d.slice(0, 7) === month)! });

  const Day = ({ day }: { day: string }) => {
    const { tasks, events } = on(day);
    const tasksShown = tasks.length > TASKS_SHOWN ? 1 : TASKS_SHOWN;
    const more = view === "month" ? Math.max(0, tasks.length - tasksShown) + Math.max(0, events.length - EVENTS_SHOWN) : 0;
    const free = !tasks.length && !events.length;
    return (
      <li className={`cal-day${day === today ? " today" : ""}${view === "month" && day.slice(0, 7) !== month ? " other" : ""}${free ? " free" : ""}`}>
        {view === "month" ? (
          <div className="cal-date">
            <span className="cal-number" aria-hidden="true">{Number(day.slice(8))}</span>
            <span className="cal-weekday" aria-hidden="true">{day === today ? "Today" : shortDay(day)}</span>
            <span className="sr-only">{longDay(day)}{day === today && ", today"}</span>
          </div>
        ) : (
          <Link href={href({ view: "day", date: day })} className="cal-date cal-into-day" aria-label={`Open ${longDay(day)}${day === today ? ", today" : ""}`}>
            <span className="cal-weekday">{day === today ? "Today" : shortDay(day)}</span>
          </Link>
        )}
        <div className="cal-items">
          {tasks.map((t, n) => chip(t, view === "month" && n >= tasksShown))}
          {events.map((e, n) => chip(e, view === "month" && n >= EVENTS_SHOWN))}
          {more > 0 && <Link href={weekHref(day)} className="cal-more" aria-label={`${more} more on ${longDay(day)}, open the week`}>{more} more</Link>}
          {free && <span className="cal-nothing muted">Nothing</span>}
        </div>
      </li>
    );
  };

  function monthView(): ReactNode {
    const weeks = Array.from({ length: days.length / 7 }, (_, n) => days.slice(n * 7, n * 7 + 7));
    const inMonth = (week: string[]) => items.some((i) => week.includes(i.date!) && i.date!.slice(0, 7) === month);
    const past = (week: string[]) => month === today.slice(0, 7) && week[6]! < today;
    const hidden = !place.all && weeks.some((w) => past(w) && inMonth(w));
    const left = weeks.filter((w) => inMonth(w) && (place.all || !past(w)));
    return (
      <>
        <div className="cal-weekdays muted" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
        {hidden && <Link href={href({ ...place, all: true })} scroll={false} className="cal-earlier">Show earlier weeks</Link>}
        {weeks.map((week) => (
          <section key={week[0]} className={`cal-week${inMonth(week) ? "" : " free"}${!place.all && past(week) ? " past" : ""}`}>
            <Link href={weekHref(week[0]!)} className="cal-into-week" aria-label={`Open the week of ${weekTitle(week[0]!)}`}>
              <span>{weekTitle(week[0]!)}</span><Arrow d={RIGHT} />
            </Link>
            <ol className="cal-days">{week.map((day) => <Day key={day} day={day} />)}</ol>
          </section>
        ))}
        {!left.length && <p className="cal-none muted">{hidden ? "Nothing else this month." : "Nothing on the calendar this month."}</p>}
      </>
    );
  }

  function dayView(): ReactNode {
    const { tasks, events } = on(place.date);
    const row = (item: ClubItem) => (
      <li key={item.id}>
        <Link {...linkTo(item)} className={`${item.kind === "task" ? "cal-task" : "cal-event"} cal-row${item.role ? ` role-${item.role}` : ""}`}>
          <span><span className="cal-name">{item.title}</span>{item.kind === "event" && (item.startTime || item.location) && <span className="cal-about">{[item.startTime && timeRange(item.startTime, item.endTime), item.location].filter(Boolean).join(", ")}</span>}</span>
          {item.role && <span className="cal-role">{ROLE_LABELS[item.role]}</span>}
          <RowStatus />
        </Link>
      </li>
    );
    return (
      <div className="cal-one-day">
        <section><h2>Events</h2>{events.length ? <ul>{events.map(row)}</ul> : <p className="muted">No events.</p>}</section>
        <section><h2>Tasks due</h2>{tasks.length ? <ul>{tasks.map(row)}</ul> : <p className="muted">Nothing due.</p>}</section>
      </div>
    );
  }

  const up = above(place);
  const title = titleOf(view, place.date, today);
  const isNow = view === "month" ? month === today.slice(0, 7) : view === "week" ? weekStart(place.date) === weekStart(today) : place.date === today;
  const closeHref = href(place);
  return (
    <>
      <main className="calendar">
        <GoBack up={up && href(up)} close={open ? closeHref : null} place={`${view} ${title}`} />
        <div className="cal-head">
          {up && <div className="cal-up"><Link href={href(up)} className="cal-back"><Arrow d={BACK} />{titleOf(up.view, up.date, today)}</Link></div>}
          <h1 id="calendar-title" tabIndex={-1}>{title}</h1>
          <nav aria-label={`Change ${view}`}>
            <Link href={href({ ...place, all: false, date: step(place, -1) })} className="cal-step" aria-label={`Previous ${view}`}><Arrow d={LEFT} /></Link>
            <Link href={href({ ...place, all: false, date: step(place, 1) })} className="cal-step" aria-label={`Next ${view}`}><Arrow d={RIGHT} /></Link>
            {!isNow && <Link href={href({ ...place, all: false, date: today })} className="cal-step cal-today">Today</Link>}
          </nav>
          <span className="cal-key muted" aria-hidden="true"><span className="cal-key-task" />Task due<span className="cal-key-event" />Event</span>
        </div>
        {quiet && <p className="cal-alert error" role="alert">{google.lastCheck ? "Google Calendar hasn't checked in for a while." : "Google Calendar isn't connected yet."} Changes here won&apos;t show up there until it does.</p>}
        <div key={view} className={`cal-view in-${view}`}>
          {view === "month" ? monthView() : view === "week" ? <ol className="cal-days">{days.map((day) => <Day key={day} day={day} />)}</ol> : dayView()}
        </div>
      </main>
      {open && (
        <ItemSidebar item={open} sources={sources} closeHref={closeHref} onCalendar>
          {open.kind === "event" && <Sharing key={open.id} id={open.id} calendar={open.calendar} status={status} />}
        </ItemSidebar>
      )}
    </>
  );
}
