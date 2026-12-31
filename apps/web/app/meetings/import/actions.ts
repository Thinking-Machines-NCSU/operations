"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { clubToday } from "@/components/dates";
import { requireAdmin } from "@/lib/admin";
import { bringIn } from "@/lib/meetings/import";

export async function importMeetings(form: FormData) {
  const officer = await requireAdmin();
  await bringIn({ kind: "officer", id: officer.id }, form.getAll("date").map(String), clubToday());
  for (const page of ["/", "/calendar"]) revalidatePath(page);
  redirect("/meetings/import");
}
