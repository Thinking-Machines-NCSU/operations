"use server";
import { CLUB_CALENDARS } from "@operations/core";
import { revalidatePath } from "next/cache";
import { officerChange } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";

/** Chooses which Google calendar shows an event, or none. The calendar script carries it out on its next check. */
export async function publish(form: FormData) {
  const officer = await requireOfficer();
  const id = String(form.get("id") ?? "");
  const to = String(form.get("to") ?? "");
  const calendar = CLUB_CALENDARS.find((c) => c === to) ?? null;
  if (/^[0-9a-f-]{36}$/.test(id) && (calendar || to === "none")) {
    await officerChange(id, officer, (item) => (item.kind === "event" && !item.deletedAt && item.calendar !== calendar ? { calendar } : null));
  }
  for (const page of ["/", "/calendar"]) revalidatePath(page);
}
