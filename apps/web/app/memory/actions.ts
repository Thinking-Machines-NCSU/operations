"use server";
import type { ClubItem, Officer } from "@operations/core";
import { revalidatePath } from "next/cache";
import { officerChange } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";

type Change = Parameters<typeof officerChange>[2];

async function handle(form: FormData, change: (item: ClubItem, officer: Officer) => ReturnType<Change>) {
  const officer = await requireOfficer();
  const id = String(form.get("id") ?? "");
  if (/^[0-9a-f-]{36}$/.test(id)) await officerChange(id, officer, (item) => change(item, officer));
  for (const page of ["/", "/memory", "/calendar"]) revalidatePath(page);
}

/** Hides an item and tells the agent not to add it again. Only the club's own items, never a test run's. */
export async function deleteItem(form: FormData) {
  await handle(form, (item, officer) => (item.deletedAt ? null : { deletedAt: new Date(), deletedById: officer.id }));
}

export async function restoreItem(form: FormData) {
  await handle(form, (item) => (item.deletedAt ? { deletedAt: null, deletedById: null } : null));
}

/** Marks a task done, or not done after all. The agent is told an officer did it. */
export async function setDone(form: FormData) {
  const done = form.get("done") === "true";
  if (!done && form.get("done") !== "false") return;
  await handle(form, (item) => (item.kind === "task" && !item.deletedAt && item.done !== done ? { done } : null));
}
