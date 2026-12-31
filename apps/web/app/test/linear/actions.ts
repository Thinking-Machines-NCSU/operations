"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin";
import { BadExport, importLinear } from "@/lib/linear/import";

export async function bringInLinear(form: FormData) {
  await requireAdmin();
  const file = form.get("file"), team = String(form.get("team") ?? "").trim();
  let problem = !(file instanceof File) || !file.size || !team ? "Pick the CSV file and give the team's name." : "";
  if (!problem) {
    try {
      await importLinear(await (file as File).text(), team);
    } catch (e) {
      if (!(e instanceof BadExport)) throw e;
      problem = e.message;
    }
  }
  revalidatePath("/test/linear");
  redirect(problem ? `/test/linear?error=${encodeURIComponent(problem.slice(0, 300))}` : "/test/linear");
}
