"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { RUN_SEARCHES } from "@operations/core";
import { missingRunSettings } from "@/lib/agent/llm";
import { createNextWeek } from "@/lib/agent/next-week";
import { RUN_SOURCES, continueTestRun, createTestRun, executeTestRun, startRuns, stopTestRun } from "@/lib/agent/test-run";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function startTestRun(form: FormData) {
  const officer = await requireAdmin();
  const channelIds = [...new Set(form.getAll("channel").map(String))].filter((id) => id in RUN_SOURCES);
  const fromDate = String(form.get("from") ?? "");
  const toDate = String(form.get("to") ?? "");
  if (!channelIds.length || !DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
    redirect("/test?error=input");
  }
  const days = (Date.parse(toDate) - Date.parse(fromDate)) / 86_400_000;
  if (days >= 31) redirect("/test?error=range");

  if (missingRunSettings().length) redirect("/test?error=setup");

  const live = form.get("live") === "on", compare = form.get("search") === "compare";
  if (live && compare) redirect("/test?error=both");

  const runs = await createTestRun({ channelIds, fromDate, toDate, officerId: officer.id, live, compare, search: RUN_SEARCHES.find((m) => m === form.get("search")) ?? "combined" });
  if (!runs) redirect("/test?error=running");
  // Runs after the redirect is sent; the run page refreshes itself while it's going.
  after(() => startRuns(runs));
  redirect(compare ? `/test/compare/${runs[0]!.pairId}` : `/test/${runs[0]!.id}`);
}

/** Goes on from a finished sandbox run with the week after it. */
export async function startNextWeek(form: FormData) {
  const officer = await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) redirect("/test");
  if (missingRunSettings().length) redirect("/test?error=setup");
  const next = await createNextWeek(id, officer.id);
  if (!next) redirect("/test?error=running");
  after(() => executeTestRun(next.id));
  redirect(`/test/${next.id}`);
}

/** The open page calls this when a run has paused. */
export async function keepGoing(id: string) {
  await requireAdmin();
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return;
  const run = await continueTestRun(id);
  if (run) after(() => executeTestRun(run.id));
}

/** Stops both runs of a comparison. */
export async function stopBoth(form: FormData) {
  await requireAdmin();
  for (const id of form.getAll("id").map(String)) if (/^[0-9a-f-]{36}$/.test(id)) await stopTestRun(id);
}

export async function stopRun(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/.test(id)) redirect("/test");
  await stopTestRun(id);
  redirect(`/test/${id}`);
}
