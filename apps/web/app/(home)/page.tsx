import { clubItems } from "@operations/core";
import { and, asc, between, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { BalanceCard, BalanceSpace } from "@/components/balance";
import { ClubLinks } from "@/components/club-links";
import { addDays, clubTime, clubToday, WEEK_AHEAD } from "@/components/dates";
import { Tasks } from "@/components/home-lists";
import { ItemPanel } from "@/components/item-panel";
import { ItemsProvider } from "@/components/items";
import { NextMeeting } from "@/components/next-meeting";
import { MEETING_WIDE } from "@/components/next-meeting-shape";
import { Timeline } from "@/components/timeline";
import { timelineRows } from "@/components/timeline-rows";
import { Week } from "@/components/week";
import { recentActivity } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { meetingPlan } from "@/lib/drive/search";
import { draftMarks } from "@/lib/drafts/marks";
import { forBrowser } from "@/lib/item-details";
import { withPages } from "@/lib/meetings/pages";
import { agendaOf } from "@/lib/meetings/plan";
import { findMeeting } from "@/lib/meetings/store";
import { viewingAs } from "@/lib/view-as";

const TIMELINE_ENTRIES = 100;

/** The first of the club's events that fits. */
async function firstEvent(fits: SQL | undefined) {
  const [event] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.kind, "event"), fits, isNull(clubItems.runId), isNull(clubItems.deletedAt)))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`).limit(1);
  return event;
}

/** The next meeting for members, until it ends, with its plan: from its page, or else from the club docs. */
async function nextMeeting(today: string) {
  const event = await firstEvent(and(eq(clubItems.calendar, "members"), or(
    gt(clubItems.date, today),
    and(eq(clubItems.date, today), or(isNull(clubItems.endTime), gt(clubItems.endTime, clubTime()))),
  )));
  if (!event) return undefined;
  const page = (await findMeeting(event.id))?.meeting;
  return { event, plan: page ? { agenda: agendaOf(page.body), topic: page.topic, url: null } : await meetingPlan(event.date!) };
}

/** Loads the lists. Opening, closing and changing items happens in the browser: see ItemsProvider. */
export default async function Home() {
  const officer = await requireOfficer();
  const role = await viewingAs(officer);
  const today = clubToday();
  const lastDay = addDays(today, WEEK_AHEAD);
  // The club's own items only, never a test run's. Open tasks come soonest first, with undated ones last.
  // One after the other. There are only four database connections, and the top bar needs one before anything can show.
  const comingUp = async () => ({ meeting: await nextMeeting(today), next: await firstEvent(gt(clubItems.date, lastDay)), pages: await withPages(), drafts: await draftMarks() });
  const [items, { meeting, next, pages, drafts }, activity, jar] = await Promise.all([getDb().select().from(clubItems)
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), or(
      and(eq(clubItems.kind, "task"), eq(clubItems.done, false)),
      and(eq(clubItems.kind, "event"), between(clubItems.date, addDays(today, -1), lastDay)),
    )))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt)), comingUp(), recentActivity({ limit: TIMELINE_ENTRIES }), cookies()]);
  // Either may be among them already.
  const others = [next, meeting?.event].filter((e) => e !== undefined).filter((e, i, all) => all.findIndex((x) => x.id === e.id) === i && !items.some((x) => x.id === e.id))
    .sort((a, b) => a.date!.localeCompare(b.date!));
  return (
    <ItemsProvider items={[...items, ...others].map(forBrowser)} pages={pages} drafts={drafts}>
      <main className="home">
        <Week today={today} meeting={meeting?.event.id} />
        <div className="home-columns">
          {meeting && <NextMeeting id={meeting.event.id} plan={meeting.plan} today={today} startWide={jar.get(MEETING_WIDE)?.value === "1"} />}
          <Suspense fallback={<BalanceSpace />}><BalanceCard /></Suspense>
          <Tasks officer={role ? { name: "", roles: [role] } : { name: officer.name, roles: officer.roles }} today={today} />
          <Timeline rows={timelineRows(activity, officer.id)} seenAt={officer.timelineSeenAt?.toISOString() ?? null} />
        </div>
        <ClubLinks />
      </main>
      <ItemPanel today={today} />
    </ItemsProvider>
  );
}
