import "server-only";
import { clubItems, type ClubItem } from "@operations/core";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { ownedBy } from "./agent/lookup";
import { getDb } from "./db";

// Standing rules: memories that say how the club does things from now on. Agents always see all of them, so there can't be many.

const MAX_RULES = 30;
export const RULES_FULL = `There are already ${MAX_RULES} standing rules. Combine two, or make one that matters less an ordinary memory (standing false), then try again.`;

export const standingRules = (runId: string | null) =>
  getDb().select().from(clubItems).where(and(ownedBy(runId), eq(clubItems.standing, true), isNull(clubItems.deletedAt))).orderBy(asc(clubItems.createdAt));

export async function roomForRule(runId: string | null) {
  const [row] = await getDb().select({ n: sql<number>`count(*)::int` }).from(clubItems).where(and(ownedBy(runId), eq(clubItems.standing, true), isNull(clubItems.deletedAt)));
  return row!.n < MAX_RULES;
}

/** Adds to a memory's history, so what was tried before is never lost. */
export const withHistory = (item: Pick<ClubItem, "notes"> | null, why: string | null | undefined, day: string) =>
  why ? [item?.notes, `${day}: ${why}`].filter(Boolean).join("\n") : undefined;
