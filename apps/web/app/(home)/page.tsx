import { clubItems } from "@operations/core";
import { and, asc, between, eq, gt, isNull, or, sql } from "drizzle-orm";
import { Suspense } from "react";
import { BalanceCard, BalanceSpace } from "@/components/balance";
import { ClubLinks } from "@/components/club-links";
import { addDays, clubToday, WEEK_AHEAD } from "@/components/dates";
import { Tasks } from "@/components/home-lists";
import { ItemPanel } from "@/components/item-panel";
import { ItemsProvider } from "@/components/items";
import { Timeline } from "@/components/timeline";
import { timelineRows } from "@/components/timeline-rows";
import { Week } from "@/components/week";
import { recentActivity } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { forBrowser } from "@/lib/item-details";

const TIMELINE_ENTRIES = 100;

/** The first event after a day. */
async function nextEvent(after: string) {
  const [event] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.kind, "event"), gt(clubItems.date, after), isNull(clubItems.runId), isNull(clubItems.deletedAt)))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`).limit(1);
  return event;
}

/** Loads the lists. Opening, closing and changing items happens in the browser: see ItemsProvider. */
export default async function Home() {
  const officer = await requireOfficer();
  const today = clubToday();
  const lastDay = addDays(today, WEEK_AHEAD);
  // The club's own items only, never a test run's. Open tasks come soonest first, with undated ones last.
  const [items, next, activity] = await Promise.all([getDb().select().from(clubItems)
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), or(
      and(eq(clubItems.kind, "task"), eq(clubItems.done, false)),
      and(eq(clubItems.kind, "event"), between(clubItems.date, addDays(today, -1), lastDay)),
    )))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt)), nextEvent(lastDay), recentActivity({ limit: TIMELINE_ENTRIES })]);
  return (
    <ItemsProvider items={[...items, ...(next ? [next] : [])].map(forBrowser)}>
      <main className="home">
        <Week today={today} />
        <div className="home-columns">
          <Suspense fallback={<BalanceSpace />}><BalanceCard /></Suspense>
          <Tasks officer={{ name: officer.name, roles: officer.roles }} today={today} />
          <Timeline rows={timelineRows(activity, officer.id)} seenAt={officer.timelineSeenAt?.toISOString() ?? null} />
        </div>
        <ClubLinks />
      </main>
      <ItemPanel today={today} />
    </ItemsProvider>
  );
}
