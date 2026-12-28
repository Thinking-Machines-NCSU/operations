"use server";
import { officers } from "@operations/core";
import { eq, sql } from "drizzle-orm";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";

/** Remembers how far this officer has looked. Pass the time of the newest entry shown, so later ones still count as new. */
export async function markTimelineSeen(newest: string) {
  const officer = await requireOfficer();
  const at = new Date(newest);
  if (Number.isNaN(at.getTime())) return;
  const seen = new Date(Math.min(at.getTime(), Date.now())).toISOString();
  // Never backwards: another tab may already have shown newer ones.
  await getDb().update(officers).set({ timelineSeenAt: sql`greatest(${officers.timelineSeenAt}, ${seen}::timestamptz)` }).where(eq(officers.id, officer.id));
}
