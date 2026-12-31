import "server-only";
import { clubBriefs, clubItems, clubReflections, meetingTopics, replyDrafts, testRuns } from "@operations/core";
import { and, desc, eq, sql } from "drizzle-orm";
import { clubToday } from "@/components/dates";
import type { Tx } from "../activity";
import { getDb } from "../db";
import { shift, weekEnd } from "./reflect";

// A long replay goes one week at a time. Each week starts with a copy of everything the one before ended with, so a week
// can be done again without touching what came before it.

type Run = Pick<typeof testRuns.$inferSelect, "status" | "live" | "pairId" | "toDate">;

/** The days after a finished sandbox run, up to that Sunday. Null if it can't go on. */
export function nextWeek(run: Run) {
  const from = shift(run.toDate, 1), today = clubToday(), sunday = weekEnd(from);
  if (run.status !== "done" || run.live || run.pairId || from > today) return null;
  return { from, to: sunday < today ? sunday : today };
}

/** Starts the week after a run. Null if another run is going, or this one can't go on. */
export async function createNextWeek(runId: string, officerId: string) {
  return getDb().transaction(async (tx) => {
    // The same lock as any other start, so two can't go at once.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('test_runs:start'))`);
    const [active] = await tx.select({ id: testRuns.id }).from(testRuns).where(eq(testRuns.status, "running")).limit(1);
    const [run] = await tx.select().from(testRuns).where(eq(testRuns.id, runId));
    const week = run && nextWeek(run);
    if (active || !week) return null;
    const [next] = await tx.insert(testRuns).values({ model: run.model, channelIds: run.channelIds, search: run.search, deploy: run.deploy, fromDate: week.from, toDate: week.to, afterId: run.id, createdById: officerId }).returning({ id: testRuns.id });
    await copy(tx, run.id, next!.id);
    return next!;
  });
}

const CHUNK = 200;
async function copy(tx: Tx, from: string, to: string) {
  const inChunks = async <T>(rows: T[], save: (some: T[]) => Promise<unknown>) => { for (let i = 0; i < rows.length; i += CHUNK) await save(rows.slice(i, i + CHUNK)); };
  // Deleted ones too: refs are counted, and it's told what not to add again.
  const items = await tx.select().from(clubItems).where(eq(clubItems.runId, from));
  const ids = new Map(items.map((i) => [i.id, crypto.randomUUID() as string]));
  await inChunks(items, (some) => tx.insert(clubItems).values(some.map((i) => ({ ...i, id: ids.get(i.id)!, runId: to }))));
  const drafts = await tx.select().from(replyDrafts).where(eq(replyDrafts.runId, from));
  await inChunks(drafts, (some) => tx.insert(replyDrafts).values(some.map(({ id: _, ...d }) => ({ ...d, runId: to, itemId: d.itemId && ids.get(d.itemId) }))));
  const topics = await tx.select().from(meetingTopics).where(eq(meetingTopics.runId, from));
  await inChunks(topics, (some) => tx.insert(meetingTopics).values(some.map(({ id: _, ...t }) => ({ ...t, runId: to }))));
  const learned = await tx.select().from(clubReflections).where(eq(clubReflections.runId, from));
  await inChunks(learned, (some) => tx.insert(clubReflections).values(some.map(({ id: _, ...r }) => ({ ...r, runId: to }))));
  const [brief] = await tx.select().from(clubBriefs).where(eq(clubBriefs.runId, from)).orderBy(desc(clubBriefs.day)).limit(1);
  if (brief) { const { id: _, ...b } = brief; await tx.insert(clubBriefs).values({ ...b, runId: to }); }
}

/** The weeks before and after a run, and what all of them up to this one cost. Undefined if any cost is unknown. */
export async function weeksAround(runId: string) {
  const db = getDb(), { id, fromDate, toDate, status, usage, afterId } = testRuns, some = { id, fromDate, toDate, status, usage, afterId };
  const before: { id: string; fromDate: string; toDate: string }[] = [];
  let cost: number | undefined = 0;
  for (let at: string | null = runId; at && before.length < 60; ) {
    const [run]: { id: string; fromDate: string; toDate: string; usage: { cost?: number } | null; afterId: string | null }[] = await db.select(some).from(testRuns).where(eq(testRuns.id, at));
    if (!run) break;
    cost = cost === undefined || (run.usage && run.usage.cost === undefined) ? undefined : cost + (run.usage?.cost ?? 0);
    if (run.id !== runId) before.unshift(run);
    at = run.afterId;
  }
  const after = await db.select(some).from(testRuns).where(and(eq(testRuns.afterId, runId))).orderBy(testRuns.createdAt);
  return { before, after, cost };
}
