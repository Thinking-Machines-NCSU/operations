"use client";
import { useState } from "react";
import { flushSync } from "react-dom";
import type { MeetingPlan } from "@/lib/drive/search";
import { BASE_PATH } from "@/lib/paths";
import { addDays, clock, dateParts, daysAway, WEEK_AHEAD } from "./dates";
import { ItemLink, useItems } from "./items";
import { StartPage } from "./meeting/start-page";
import { MEETING_WIDE } from "./next-meeting-shape";

/** More than this and the rest is left to the doc. */
const SHOWN = 8;
const YEAR_S = 31_536_000;
const strokes = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;

const DocIcon = () => <svg {...strokes}><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4" /></svg>;

let latest: ViewTransition | null = null;
/** Changes the page with everything on Home sliding to its new place, if the browser can and motion is welcome. */
function glide(change: () => void) {
  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
  const root = document.documentElement;
  root.classList.add("resizing");
  const mine = latest = document.startViewTransition(() => flushSync(change));
  // A second click starts another one, which still needs the names.
  mine.finished.finally(() => { if (latest === mine) root.classList.remove("resizing"); });
}

/** The next members' meeting and its agenda. A button makes it wide or moves it back to the side; phones have one shape. */
export function NextMeeting({ id, plan, today, startWide }: { id: string; plan: MeetingPlan | null; today: string; startWide: boolean }) {
  const { items, hasPage } = useItems();
  const event = items.find((i) => i.id === id), page = hasPage(id);
  const [wide, setWide] = useState(startWide);
  // Just deleted.
  if (!event) return null;
  const { weekday, number, month } = dateParts(event.date!);
  const soon = daysAway(event.date!, today), at = event.startTime ? `, ${clock(event.startTime)}` : "";
  const agenda = plan?.agenda ?? [], more = agenda.length - SHOWN, timed = agenda.some((a) => a.time);
  const resize = () => {
    document.cookie = `${MEETING_WIDE}=${wide ? 0 : 1}; path=${BASE_PATH}; max-age=${YEAR_S}; samesite=lax`;
    glide(() => setWide(!wide));
  };
  const label = wide ? "Move to the side" : "Make it wide";
  return (
    <section className={`meeting${wide ? " wide" : ""}`} aria-label="Next meeting">
      <div className="meeting-day" aria-hidden="true">{weekday}<strong>{number}</strong>{month}</div>
      <div className="meeting-about">
        <p className="meeting-when">{soon}</p>
        {/* In the week above, its own card there has the id, so closing the sidebar goes back to that one. */}
        <h2><ItemLink item={id} id={event.date! > addDays(today, WEEK_AHEAD) ? `item-${id}` : undefined}>{event.title}</ItemLink></h2>
        <p className="meeting-when">{weekday}, {month} {number}{at}</p>
        <p className="meeting-soon">{soon}{at}</p>
        {event.location && <p>{event.location}</p>}
      </div>
      <div className="meeting-agenda">
        <h3>{agenda.length || !plan?.topic ? "Agenda" : "Topic"}</h3>
        {agenda.length > 0 ? (
          <ol className={timed ? "timed" : undefined}>
            {agenda.slice(0, SHOWN).map((a, i) => (
              <li key={i} style={{ "--i": i } as React.CSSProperties}>
                <span>{timed ? a.time : i + 1}</span><strong>{a.title}</strong>
                {a.detail && <span className="meeting-detail">{a.detail}</span>}
              </li>
            ))}
          </ol>
        ) : <p>{plan?.topic ?? (page ? "Nothing on the agenda yet." : "Nothing in the club docs yet.")}</p>}
        {more > 0 && <p>And {more} more {page ? "on the page" : "in the doc"}.</p>}
      </div>
      {page ? <ItemLink item={id} className="meeting-doc"><DocIcon />Open the page</ItemLink>
        : plan?.url ? <a className="meeting-doc" href={plan.url} target="_blank" rel="noreferrer"><DocIcon />Meeting doc</a>
        : <StartPage id={id} date={event.date!} calendar={event.calendar} className="meeting-doc" />}
      <button type="button" className="meeting-size" onClick={resize} title={label} aria-label={label}>
        <svg {...strokes}><path d={wide ? "M20 10h-6V4M14 10l7-7" : "M14 4h6v6M20 4l-7 7"} /><path d={wide ? "M4 14h6v6M10 14l-7 7" : "M10 20H4v-6M4 20l7-7"} /></svg>
      </button>
    </section>
  );
}
