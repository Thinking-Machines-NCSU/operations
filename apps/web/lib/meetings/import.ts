import "server-only";
import { clubItems, driveSections, meetings } from "@operations/core";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor } from "../activity";
import { getDb } from "../db";
import { meetingSchedule } from "../drive/search";
import { removeSecrets } from "../private";
import { pageFromDoc } from "./plan";
import { addMeeting } from "./store";
import { currentText } from "../drive/versions";

// Brings the club doc's schedule and weekly plans in as meetings, once, for an officer to check.

export type Found = { date: string; topic: string; doc: string; docUrl: string | null; body: string; /** The event that day it goes with. */ event: { ref: string; title: string } | null; here: boolean };

export async function meetingsInDocs(): Promise<Found[]> {
  const db = getDb(), schedule = await meetingSchedule(new Date()), dates = schedule.map((m) => m.date);
  if (!dates.length) return [];
  const fileIds = [...new Set(schedule.flatMap((m) => (m.plan ? [m.plan.file.id] : [])))];
  const events = await db.select({ item: clubItems, meetingId: meetings.id }).from(clubItems).leftJoin(meetings, eq(meetings.itemId, clubItems.id))
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), eq(clubItems.kind, "event"), inArray(clubItems.date, dates))).orderBy(sql`${clubItems.calendar} = 'members' desc nulls last`, asc(clubItems.createdAt));
  const sections = fileIds.length ? await db.select({ fileId: driveSections.fileId, heading: driveSections.heading, text: driveSections.text }).from(driveSections).where(and(inArray(driveSections.fileId, fileIds), currentText)).orderBy(asc(driveSections.position)) : [];
  return schedule.map((m) => {
    const that = events.filter((e) => e.item.date === m.date), top = m.plan?.section.heading;
    // A long plan is stored in parts, and its own headings are below it.
    const parts = top ? sections.filter((s) => s.fileId === m.plan!.file.id && (s.heading === top || s.heading.startsWith(`${top} (part `) || s.heading.startsWith(`${top} > `))) : [];
    let last = top;
    const text = parts.map((s) => {
      const heading = s.heading.replace(/ \(part \d+\)$/, ""), sub = heading !== last && top ? heading.slice(top.length + 3) : "";
      last = heading;
      return `${sub ? `\n## ${sub}\n` : ""}${s.text}`;
    }).join("\n");
    const match = that.find((e) => e.item.calendar === "members") ?? that.find((e) => /meeting/i.test(e.item.title) && !/officer/i.test(e.item.title));
    return {
      date: m.date, topic: m.topic, doc: (m.plan ?? m.schedule).file.name, docUrl: (m.plan ?? m.schedule).file.url, body: pageFromDoc(removeSecrets(text)),
      event: match ? { ref: match.item.ref, title: match.item.title } : null, here: that.some((e) => e.meetingId),
    };
  });
}

/** New events stay in the app: nothing goes on a Google calendar until an officer puts it there. */
export async function bringIn(by: Extract<Actor, { kind: "officer" }>, dates: string[], today: string) {
  const chosen = (await meetingsInDocs()).filter((f) => !f.here && dates.includes(f.date));
  // All or none, so a mistake halfway doesn't leave half a schedule.
  await getDb().transaction(async (tx) => {
    // A second click waits here, then finds them already added.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('meetings:import'))`);
    const there = new Set((await tx.select({ date: clubItems.date }).from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId)).where(isNull(clubItems.deletedAt))).map((r) => r.date));
    for (const f of chosen) if (!there.has(f.date)) await addMeeting(by, { date: f.date, topic: f.topic || null, eventRef: f.event?.ref, calendar: null, body: f.body || undefined, docUrl: f.docUrl, withTasks: false, today }, undefined, tx);
  });
  return chosen.length;
}
