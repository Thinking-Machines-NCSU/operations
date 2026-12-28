import { calendarEvents, clubItems, type CalendarEvent, type ClubItem } from "@operations/core";
import { and, asc, eq, gte, isNotNull, isNull, lte } from "drizzle-orm";
import Link from "next/link";
import { deleteItem } from "@/app/memory/actions";
import { ClubItemRow } from "@/components/club-item";
import { SubmitButton } from "@/components/submit-button";
import { requireOfficer } from "@/lib/auth";
import { calendarState, publishFrom } from "@/lib/calendar/sync";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";
import { publish } from "./actions";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** The script checks every 5 minutes. */
const QUIET_TOO_LONG_MS = 20 * 60_000;

// Days are handled as UTC midnights, so daylight saving can't shift them.
const key = (d: Date) => d.toISOString().slice(0, 10);
const shiftMonth = (month: string, by: number) => key(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1))).slice(0, 7);
const clock = (t: string) => `${Number(t.slice(0, 2)) % 12 || 12}${t.slice(3) === "00" ? "" : `:${t.slice(3)}`}${Number(t.slice(0, 2)) < 12 ? "am" : "pm"}`;

/** Whole weeks, Sunday to Saturday, that cover the month. */
function weeksOf(month: string) {
  const first = new Date(`${month}-01T00:00:00Z`);
  const start = first.getTime() - first.getUTCDay() * 86_400_000;
  const days: string[] = [];
  for (let t = start; days.length % 7 || key(new Date(t)).slice(0, 7) <= month; t += 86_400_000) days.push(key(new Date(t)));
  return days;
}

function Publish({ item, link, onGoogle }: { item: ClubItem; link: CalendarEvent | null; onGoogle: boolean }) {
  const name = item.calendar === "members" ? "members' calendar" : "officers' calendar";
  const old = !link && item.date! < publishFrom();
  const status = !item.calendar
    ? link && !link.gone ? "Coming off Google Calendar within about 5 minutes." : "Only in this app."
    : onGoogle ? `On the ${name}.` : old ? "Too old to add to Google Calendar." : `Going to the ${name} within about 5 minutes.`;
  return (
    <form action={publish} className="publish">
      <input type="hidden" name="id" value={item.id} />
      <p className="small">{status}</p>
      <div className="buttons">
        {item.calendar !== "officers" && <SubmitButton pendingText="Working…" name="to" value="officers">Publish to officers&apos; calendar</SubmitButton>}
        {item.calendar !== "members" && <SubmitButton pendingText="Working…" name="to" value="members">Publish to members&apos; calendar</SubmitButton>}
        {item.calendar && <SubmitButton pendingText="Working…" name="to" value="none">Take off Google Calendar</SubmitButton>}
      </div>
      {item.calendar !== "members" && <p className="muted small">Anyone with the link can see the members&apos; calendar. It shows the title, time and place, not the notes. Nobody gets a notice from us.</p>}
    </form>
  );
}

/** The club's events. Each one can be shown on the officers' or the members' Google calendar. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string; event?: string }> }) {
  await requireOfficer();
  const params = await searchParams;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const month = /^20\d{2}-(0[1-9]|1[0-2])$/.test(params.month ?? "") ? params.month! : today.slice(0, 7);
  const days = weeksOf(month);
  const [rows, google] = await Promise.all([
    getDb().select({ item: clubItems, link: calendarEvents }).from(clubItems)
      .leftJoin(calendarEvents, eq(calendarEvents.itemId, clubItems.id))
      .where(and(isNull(clubItems.runId), eq(clubItems.kind, "event"), isNull(clubItems.deletedAt), isNotNull(clubItems.date), gte(clubItems.date, days[0]!), lte(clubItems.date, days.at(-1)!)))
      .orderBy(asc(clubItems.date), asc(clubItems.startTime)),
    calendarState(),
  ]);
  const open = rows.find((r) => r.item.id === params.event);
  const sourcesOf = await itemSources(open ? [open.item] : []);
  const quiet = !google.lastCheck || Date.now() - google.lastCheck.getTime() > QUIET_TOO_LONG_MS;
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });

  return (
    <main className="wide">
      <header className="top">
        <h1>Calendar</h1>
        <Link href="/">Home</Link>
      </header>
      {quiet && <p className="error small" role="alert">{google.lastCheck ? "The Google Calendar script hasn't checked in for a while." : "Google Calendar isn't connected yet."} Changes here won&apos;t show up there until it runs.</p>}
      <nav className="month-nav" aria-label="Month">
        <Link href={`/calendar?month=${shiftMonth(month, -1)}`} aria-label="Previous month">←</Link>
        <h2>{title}</h2>
        <Link href={`/calendar?month=${shiftMonth(month, 1)}`} aria-label="Next month">→</Link>
        <span className="legend small muted"><span className="dot members" /> Members <span className="dot officers" /> Officers <span className="dot" /> Only here</span>
      </nav>
      {open && (
        <section className="card" id="event">
          <ul className="items">
            <ClubItemRow item={open.item} sources={sourcesOf(open.item)}>
              <form action={deleteItem} className="item-action">
                <input type="hidden" name="id" value={open.item.id} />
                <SubmitButton pendingText="Deleting…">Delete</SubmitButton>
              </form>
            </ClubItemRow>
          </ul>
          <Publish item={open.item} link={open.link} onGoogle={Boolean(open.item.calendar && open.link && !open.link.gone && open.link.calendarId === google.ids[open.item.calendar])} />
          <Link className="small" href={`/calendar?month=${month}`}>Close</Link>
        </section>
      )}
      <div className="month">
        {DAYS.map((d) => <div key={d} className="weekday small muted">{d}</div>)}
        {days.map((day) => {
          const events = rows.filter((r) => r.item.date === day);
          return (
            <div key={day} className={`day${day.slice(0, 7) === month ? "" : " other"}${day === today ? " today" : ""}${events.length ? "" : " empty"}`}>
              <div className="small muted"><span className="day-name">{DAYS[new Date(day).getUTCDay()]} </span>{Number(day.slice(8))}</div>
              {events.map(({ item }) => (
                <Link key={item.id} href={`/calendar?month=${month}&event=${item.id}`} className={`event small ${item.calendar ?? ""}${item.id === open?.item.id ? " open" : ""}`}>
                  {item.startTime && <span className="muted">{clock(item.startTime)} </span>}{item.title}
                </Link>
              ))}
            </div>
          );
        })}
      </div>
    </main>
  );
}
