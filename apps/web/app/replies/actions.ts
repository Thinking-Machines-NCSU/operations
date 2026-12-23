"use server";
import type { Officer } from "@operations/core";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOfficer } from "@/lib/auth";
import { approveReply, cancelReply, discardReply, settleReply } from "@/lib/gmail/replies";

/** Runs one click. If someone else got there first, nothing happens and the page says so. */
async function handle(form: FormData, act: (id: string, officer: Officer) => Promise<boolean>) {
  const officer = await requireOfficer();
  const id = String(form.get("id") ?? "");
  const ok = /^[0-9a-f-]{36}$/.test(id) && (await act(id, officer));
  revalidatePath("/replies");
  redirect(ok ? "/replies" : "/replies?error=handled");
}

const approve = (form: FormData, mode: "send" | "draft") =>
  handle(form, (id, officer) => approveReply(id, officer, { mode, text: String(form.get("text") ?? ""), everyone: form.get("everyone") === "on" }));

export async function sendNow(form: FormData) {
  await approve(form, "send");
}
export async function putInGmail(form: FormData) {
  await approve(form, "draft");
}
export async function cancel(form: FormData) {
  await handle(form, cancelReply);
}
export async function discard(form: FormData) {
  await handle(form, discardReply);
}
export async function markDone(form: FormData) {
  await handle(form, (id, officer) => settleReply(id, officer, true));
}
export async function markNotDone(form: FormData) {
  await handle(form, (id, officer) => settleReply(id, officer, false));
}
