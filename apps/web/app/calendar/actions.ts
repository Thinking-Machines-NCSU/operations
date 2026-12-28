"use server";
import { CLUB_CALENDARS, clubItems } from "@operations/core";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";

/** Chooses which Google calendar shows an event, or none. The calendar script carries it out on its next check. */
export async function publish(form: FormData) {
  await requireOfficer();
  const id = String(form.get("id") ?? "");
  const to = String(form.get("to") ?? "");
  const calendar = CLUB_CALENDARS.find((c) => c === to) ?? null;
  if (/^[0-9a-f-]{36}$/.test(id) && (calendar || to === "none")) {
    await getDb().update(clubItems).set({ calendar, updatedAt: new Date() })
      .where(and(eq(clubItems.id, id), eq(clubItems.kind, "event"), isNull(clubItems.runId), isNull(clubItems.deletedAt)));
  }
  revalidatePath("/calendar");
}
