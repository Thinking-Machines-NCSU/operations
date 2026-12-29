"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Arrow, LEFT, RIGHT } from "./arrow";
import { addDays, clock, dayLabel, daysBetween, dueLabel, shortDay, spanTitle, WEEK_AHEAD } from "./dates";
import { ItemLink, useItems, type Item } from "./items";

/** Where the row is scrolled to. The server draws it at the start, as wide as a laptop. */
const START = { first: 0, fit: 7, atEnd: false };

/**
 * Yesterday to two weeks from today, a week at a time. If the days in view are empty, the next event covers the last
 * one and stays there while the days scroll behind it. After the last day comes the first event later than that.
 */
export function Week({ today }: { today: string }) {
  const events = useItems().items.filter((i) => i.kind === "event");
  const row = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(START);
  const place = useRef<{ first: number; atEnd: boolean } | null>(null);

  const measure = useCallback(() => {
    const el = row.current;
    // A last scroll can arrive while going to another page.
    if (!el) return;
    const first = Math.round(el.scrollLeft / dayWidth(el)), atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
    const fit = Number(getComputedStyle(el).getPropertyValue("--days"));
    place.current = { first, atEnd };
    setView((v) => (v.first === first && v.fit === fit && v.atEnd === atEnd ? v : { first, fit, atEnd }));
  }, []);
  // Days change width with the page, such as when the sidebar opens. The row stays on the same day.
  useEffect(() => {
    const el = row.current!;
    const watch = new ResizeObserver(() => {
      // A phone fits three days, so it opens on today, with yesterday just before it.
      const at = place.current ?? { first: Number(getComputedStyle(el).getPropertyValue("--days")) < START.fit ? 1 : 0, atEnd: false };
      el.scrollLeft = at.atEnd ? el.scrollWidth : at.first * dayWidth(el);
      measure();
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, [measure]);

  const days = Array.from({ length: WEEK_AHEAD + 2 }, (_, n) => addDays(today, n - 1));
  const shown = days.slice(view.first, view.first + view.fit);
  const lastShown = shown.at(-1)!, end = days.at(-1)!;
  const upcoming = events.some((e) => shown.includes(e.date!)) ? undefined : events.find((e) => e.date! > lastShown);
  const later = events.find((e) => e.date! > end);
  const next = upcoming ?? later;

  const go = (way: 1 | -1) => {
    const el = row.current!;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: (view.first + way * (view.fit - (upcoming ? 1 : 0))) * dayWidth(el), behavior: calm ? "auto" : "smooth" });
  };
  const card = (e: Item, id?: string) => (
    <ItemLink key={e.id} item={e.id} id={id} className={`week-event${e.role ? ` role-${e.role}` : ""}`}>
      <strong>{e.title}</strong>
      {e.startTime && <span>{clock(e.startTime)}</span>}
    </ItemLink>
  );
  return (
    <section>
      <div className="week-head">
        <h1 aria-live="polite">{view.first < 2 ? "This week" : spanTitle(shown[0]!, shown.at(upcoming ? -2 : -1)!)}</h1>
        <button type="button" className="cal-step" aria-label="Earlier days" disabled={view.first === 0} onClick={() => go(-1)}><Arrow d={LEFT} /></button>
        <button type="button" className="cal-step" aria-label="Later days" disabled={view.atEnd} onClick={() => go(1)}><Arrow d={RIGHT} /></button>
      </div>
      <div className="week-scroll" ref={row} onScroll={measure} tabIndex={0} role="region" aria-label="Days">
        <ol className={`week${upcoming ? " has-next" : ""}`}>
          {days.map((day) => (
            <li key={day} className={`week-day${day === today ? " today" : ""}`}>
              <span className="week-label">{dayLabel(day, today)}</span>
              <div className="week-events">
                {/* While it's also the next event, that card has the id, so closing the sidebar goes back there. */}
                {events.filter((e) => e.date === day).map((e) => card(e, e.id === upcoming?.id ? undefined : `item-${e.id}`))}
              </div>
            </li>
          ))}
          {later && (
            <li className="week-skip" aria-hidden="true">
              <svg width="20" height="6" viewBox="0 0 20 6" fill="currentColor"><circle cx="3" cy="3" r="2" /><circle cx="10" cy="3" r="2" /><circle cx="17" cy="3" r="2" /></svg>
            </li>
          )}
          {next && (
            <li className="week-next">
              <span className="week-label">Next, {daysBetween(today, next.date!) < 7 ? shortDay(next.date!) : dueLabel(next.date!, today)}</span>
              <div className="week-events">{card(next, `item-${next.id}`)}</div>
            </li>
          )}
        </ol>
      </div>
      {events.length === 0 && <p className="muted week-none">Nothing on the calendar yet.</p>}
    </section>
  );
}

/** One day and the space after it. */
function dayWidth(row: HTMLElement) {
  const [a, b] = row.querySelectorAll<HTMLElement>(".week-day");
  return b!.getBoundingClientRect().left - a!.getBoundingClientRect().left;
}
