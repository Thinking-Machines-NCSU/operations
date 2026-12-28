"use server";
import { clubItems } from "@operations/core";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";

const idFrom = (form: FormData) => {
  const id = String(form.get("id") ?? "");
  return /^[0-9a-f-]{36}$/.test(id) ? id : null;
};

/** Hides an item and tells the agent not to add it again. Only the club's own items, never a test run's. */
export async function deleteItem(form: FormData) {
  const officer = await requireOfficer();
  const id = idFrom(form);
  if (id) {
    await getDb().update(clubItems).set({ deletedAt: new Date(), deletedById: officer.id })
      .where(and(eq(clubItems.id, id), isNull(clubItems.runId), isNull(clubItems.deletedAt)));
  }
  revalidatePath("/memory");
  revalidatePath("/calendar");
}

export async function restoreItem(form: FormData) {
  await requireOfficer();
  const id = idFrom(form);
  if (id) {
    await getDb().update(clubItems).set({ deletedAt: null, deletedById: null })
      .where(and(eq(clubItems.id, id), isNull(clubItems.runId), isNotNull(clubItems.deletedAt)));
  }
  revalidatePath("/memory");
}
