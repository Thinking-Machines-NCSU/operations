"use client";
import type { ClubItem } from "@operations/core";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";
import { BASE_PATH } from "@/lib/paths";
import { above, covers, daysIn, href, loadedAround, readPlace, step, titleOf, type Loaded, type Place } from "./calendar-place";
import { clock, longDay, shortDay, timeRange, weekStart, weekTitle } from "./dates";
import { GoBack } from "./go-back";
import { ROLE_LABELS } from "./roles";
import { RowStatus } from "./row-status";

export type CalendarItem = Pick<ClubItem, "id" | "kind" | "title" | "role" | "date" | "startTime" | "endTime" | "location">;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** What fits in a month square. The rest is behind "2 more". */
const TASKS_SHOWN = 2, EVENTS_SHOWN = 2;

const Arrow = ({ d }: { d: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const LEFT = "M15 5l-7 7 7 7", RIGHT = "M9 5l7 7-7 7", BACK = "M19 12H5M11 6l-6 6 6 6";

/** A link to another view. `move` goes there without the server if it can. It's a real link, so it also opens in a new tab. */
function Go({ move, to, stay = false, children, ...rest }: { move: (to: Place, stay: boolean) => boolean; to: Place; /** Keeps the scroll position. */ stay?: boolean; className: string; "aria-label"?: string; children: ReactNode }) {
  return <Link {...rest} href={href(to)} prefetch={false} scroll={!stay} onNavigate={(e) => { if (move(to, stay)) e.preventDefault(); }}>{children}</Link>;
}

/**
 * The calendar itself. It moves between months, weeks and days in the browser, using the days already loaded, and
 * asks the server for more in the background. `sidebar` is the open item's, which does come from the server.
 */
export function CalendarView({ items, loaded, today, notice, openId, sidebar }: { items: CalendarItem[]; loaded: Loaded; today: string; notice: ReactNode; openId: string | undefined; sidebar: ReactNode }) {
  const router = useRouter();
  const params = useSearchParams();
  const place = readPlace((key) => params.get(key), today);
  const { view } = place;
  const days = daysIn(place);
  const month = place.date.slice(0, 7);
  // Moving away drops the item from the address, which closes the sidebar before the server hears about it.
  const open = openId && params.get("item") === openId ? openId : undefined;

  const around = loadedAround(place.date);
  const missing = around.from < loaded.from || around.to > loaded.to;
  const asked = useRef("");
  useEffect(() => {
    if (!missing || asked.current === month) return;
    asked.current = month;
    router.refresh();
  }, [router, missing, month]);

  /** Goes there right away if its days are loaded. If not, says so, and the server has to be asked. */
  const goNow = (to: Place, stay = false) => {
    if (!covers(loaded, to)) return false;
    window.history.pushState(null, "", BASE_PATH + href(to));
    if (!stay) window.scrollTo(0, 0);
    return true;
  };
  const go = (to: Place) => { if (!goNow(to)) router.push(href(to)); };

  const linkTo = (item: CalendarItem) => ({
    href: href({ ...place, item: item.id === open ? undefined : item.id }), scroll: false, id: `item-${item.id}`, "aria-current": item.id === open ? ("true" as const) : undefined,
  });
  const chip = (item: CalendarItem, extra = false) => (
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
  const weekOf = (day: string): Place => ({ view: "week", date: days.find((d) => weekStart(d) === weekStart(day) && d.slice(0, 7) === month)! });

  const dayCell = (day: string) => {
    const { tasks, events } = on(day);
    const tasksShown = tasks.length > TASKS_SHOWN ? 1 : TASKS_SHOWN;
    const more = view === "month" ? Math.max(0, tasks.length - tasksShown) + Math.max(0, events.length - EVENTS_SHOWN) : 0;
    const free = !tasks.length && !events.length;
    return (
      <li key={day} className={`cal-day${day === today ? " today" : ""}${view === "month" && day.slice(0, 7) !== month ? " other" : ""}${free ? " free" : ""}`}>
        {view === "month" ? (
          <div className="cal-date">
            <span className="cal-number" aria-hidden="true">{Number(day.slice(8))}</span>
            <span className="cal-weekday" aria-hidden="true">{day === today ? "Today" : shortDay(day)}</span>
            <span className="sr-only">{longDay(day)}{day === today && ", today"}</span>
          </div>
        ) : (
          <Go move={goNow} to={{ view: "day", date: day }} className="cal-date cal-into-day" aria-label={`Open ${longDay(day)}${day === today ? ", today" : ""}`}>
            <span className="cal-weekday">{day === today ? "Today" : shortDay(day)}</span>
          </Go>
        )}
        <div className="cal-items">
          {tasks.map((t, n) => chip(t, view === "month" && n >= tasksShown))}
          {events.map((e, n) => chip(e, view === "month" && n >= EVENTS_SHOWN))}
          {more > 0 && <Go move={goNow} to={weekOf(day)} className="cal-more" aria-label={`${more} more on ${longDay(day)}, open the week`}>{more} more</Go>}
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
        {hidden && <Go move={goNow} to={{ ...place, all: true }} stay className="cal-earlier">Show earlier weeks</Go>}
        {weeks.map((week) => (
          <section key={week[0]} className={`cal-week${inMonth(week) ? "" : " free"}${!place.all && past(week) ? " past" : ""}`}>
            <Go move={goNow} to={weekOf(week[0]!)} className="cal-into-week" aria-label={`Open the week of ${weekTitle(week[0]!)}`}>
              <span>{weekTitle(week[0]!)}</span><Arrow d={RIGHT} />
            </Go>
            <ol className="cal-days">{week.map(dayCell)}</ol>
          </section>
        ))}
        {!left.length && <p className="cal-none muted">{hidden ? "Nothing else this month." : "Nothing on the calendar this month."}</p>}
      </>
    );
  }

  function dayView(): ReactNode {
    const { tasks, events } = on(place.date);
    const row = (item: CalendarItem) => (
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
  return (
    <>
      <main className="calendar">
        <GoBack onUp={up && (() => go(up))} close={open ? href(place) : null} place={`${view} ${title}`} />
        <div className="cal-head">
          {up && <div className="cal-up"><Go move={goNow} to={up} className="cal-back"><Arrow d={BACK} />{titleOf(up.view, up.date, today)}</Go></div>}
          <h1 id="calendar-title" tabIndex={-1}>{title}</h1>
          <nav aria-label={`Change ${view}`}>
            <Go move={goNow} to={{ view, date: step(place, -1) }} className="cal-step" aria-label={`Previous ${view}`}><Arrow d={LEFT} /></Go>
            <Go move={goNow} to={{ view, date: step(place, 1) }} className="cal-step" aria-label={`Next ${view}`}><Arrow d={RIGHT} /></Go>
            {!isNow && <Go move={goNow} to={{ view, date: today }} className="cal-step cal-today">Today</Go>}
          </nav>
          <span className="cal-key muted" aria-hidden="true"><span className="cal-key-task" />Task due<span className="cal-key-event" />Event</span>
        </div>
        {notice}
        <div key={view} className={`cal-view in-${view}`}>
          {view === "month" ? monthView() : view === "week" ? <ol className="cal-days">{days.map(dayCell)}</ol> : dayView()}
        </div>
      </main>
      {open && sidebar}
    </>
  );
}
