"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { CLUB_CHANNELS, createTestRun, executeTestRun } from "@/lib/agent/test-run";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function startTestRun(form: FormData) {
  const officer = await requireAdmin();
  const channelIds = form.getAll("channel").map(String).filter((id) => id in CLUB_CHANNELS);
  const fromDate = String(form.get("from") ?? "");
  const toDate = String(form.get("to") ?? "");
  if (!channelIds.length || !DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
    redirect("/test?error=input");
  }
  const days = (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000;
  if (days > 31) redirect("/test?error=range");

  const run = await createTestRun({ channelIds, fromDate, toDate, officerId: officer.id });
  // Runs after the redirect is sent; the run page refreshes itself while it's going.
  after(() => executeTestRun(run.id));
  redirect(`/test/${run.id}`);
}
