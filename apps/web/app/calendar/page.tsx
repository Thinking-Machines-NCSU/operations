import { clubItems } from "@operations/core";
import { and, asc, between, eq, isNull, or, sql } from "drizzle-orm";
import { loadedAround, readPlace } from "@/components/calendar-place";
import { CalendarView } from "@/components/calendar-view";
import { clubToday } from "@/components/dates";
import { ItemPanel } from "@/components/item-panel";
import { ItemsProvider } from "@/components/items";
import { requireOfficer } from "@/lib/auth";
import { calendarState } from "@/lib/calendar/sync";
import { getDb } from "@/lib/db";
import { draftMarks } from "@/lib/drafts/marks";
import { forBrowser, isQuiet } from "@/lib/item-details";
import { withPages } from "@/lib/meetings/pages";

/** Loads the days. Moving between months, weeks and days, and opening items, happens in the browser. */
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string; all?: string }> }) {
  await requireOfficer();
  const params = await searchParams;
  const today = clubToday();
  const place = readPlace((key) => params[key as "view" | "date" | "all"], today);
  const loaded = loadedAround(place.date);
  const [items, google, pages, drafts] = await Promise.all([
    getDb().select().from(clubItems)
      .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), between(clubItems.date, loaded.from, loaded.to), or(eq(clubItems.kind, "event"), and(eq(clubItems.kind, "task"), eq(clubItems.done, false)))))
      .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt), asc(clubItems.id)),
    calendarState(),
    withPages(),
    draftMarks(),
  ]);
  return (
    <ItemsProvider items={items.map(forBrowser)} pages={pages} drafts={drafts}>
      <CalendarView
        loaded={loaded}
        today={today}
        notice={isQuiet(google.lastCheck) && <p className="cal-alert error" role="alert">{google.lastCheck ? "Google Calendar hasn't checked in for a while." : "Google Calendar isn't connected yet."} Changes here won&apos;t show up there until it does.</p>}
      />
      <ItemPanel today={today} onCalendar />
    </ItemsProvider>
  );
}
