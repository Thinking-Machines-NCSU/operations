import "server-only";
import { clubItems, meetings } from "@operations/core";
import { and, asc, eq, gte, ilike, isNull, or, sql } from "drizzle-orm";
import { getDb } from "../db";
import { notReady } from "./plan";
import { listMeetings, meetingTasks } from "./store";

/** The events that have a meeting page. */
export const withPages = async () => (await getDb().select({ id: meetings.itemId }).from(meetings)).map((m) => m.id);

/** How many events without a page are offered one. */
const OFFERED = 4;

/** Every meeting page with what it still needs, and the next meetings that could use one. */
export async function meetingList(today: string) {
  const rows = await listMeetings();
  const tasksOf = await meetingTasks(rows.map((r) => r.meeting.id));
  const without = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.kind, "event"), or(eq(clubItems.calendar, "members"), and(eq(clubItems.calendar, "officers"), ilike(clubItems.title, "%meeting%"))), gte(clubItems.date, today), isNull(clubItems.runId), isNull(clubItems.deletedAt),
      sql`not exists (select 1 from ${meetings} where ${meetings.itemId} = ${clubItems.id})`))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`).limit(OFFERED);
  return { meetings: rows.map(({ event, meeting }) => ({ event, kind: meeting.kind, topic: meeting.topic, lead: meeting.lead, needed: notReady(event, meeting, tasksOf(meeting.id), today).length })), without };
}
