import { calendarEvents, clubItems, type ClubItem } from "@operations/core";
import { and, asc, between, eq, isNull, or, sql } from "drizzle-orm";
import { href, loadedAround, readPlace } from "@/components/calendar-place";
import { CalendarView } from "@/components/calendar-view";
import { clubToday } from "@/components/dates";
import { ItemSidebar } from "@/components/item-sidebar";
import { findItem, sourcesOf } from "@/components/open-item";
import { Sharing } from "@/components/sharing";
import { requireOfficer } from "@/lib/auth";
import { calendarState, publishFrom } from "@/lib/calendar/sync";
import { getDb } from "@/lib/db";

/** The script checks every 5 minutes. */
const QUIET_TOO_LONG_MS = 20 * 60_000;

/** Loads the days and the open item. Moving between months, weeks and days happens in CalendarView. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; all?: string; item?: string }> }) {
  await requireOfficer();
  const params = await searchParams;
  const today = clubToday();
  const place = readPlace((key) => params[key as "view" | "date" | "all"], today);
  const loaded = loadedAround(place.date);
  const [items, google] = await Promise.all([
    getDb().select().from(clubItems)
      .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), between(clubItems.date, loaded.from, loaded.to), or(eq(clubItems.kind, "event"), and(eq(clubItems.kind, "task"), eq(clubItems.done, false)))))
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

  return (
    <CalendarView
      items={items.map(({ id, kind, title, role, date, startTime, endTime, location }) => ({ id, kind, title, role, date, startTime, endTime, location }))}
      loaded={loaded}
      today={today}
      notice={quiet && <p className="cal-alert error" role="alert">{google.lastCheck ? "Google Calendar hasn't checked in for a while." : "Google Calendar isn't connected yet."} Changes here won&apos;t show up there until it does.</p>}
      openId={open?.id}
      sidebar={open && (
        <ItemSidebar item={open} sources={sources} closeHref={href(place)} onCalendar>
          {open.kind === "event" && <Sharing key={open.id} id={open.id} calendar={open.calendar} status={status} />}
        </ItemSidebar>
      )}
    />
  );
}
