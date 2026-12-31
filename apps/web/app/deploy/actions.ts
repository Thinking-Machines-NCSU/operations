"use server";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { clubToday } from "@/components/dates";
import { requireAdmin } from "@/lib/admin";
import { missingRunSettings } from "@/lib/agent/llm";
import { createNextWeek } from "@/lib/agent/next-week";
import { weekEnd } from "@/lib/agent/reflect";
import { createTestRun, executeTestRun, RUN_SOURCES, startRuns, stopTestRun } from "@/lib/agent/test-run";

const UUID = /^[0-9a-f-]{36}$/;

/** The first week, always in a sandbox: this page can't start a run that saves to the club's memory. */
export async function startFirstWeek(form: FormData) {
  const officer = await requireAdmin();
  const from = String(form.get("from") ?? ""), today = clubToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from)) || from > today) redirect("/deploy?error=day");
  if (missingRunSettings().length) redirect("/deploy?error=setup");
  const sunday = weekEnd(from);
  const runs = await createTestRun({ channelIds: Object.keys(RUN_SOURCES), fromDate: from, toDate: sunday < today ? sunday : today, officerId: officer.id, search: "combined", deploy: true });
  if (!runs) redirect("/deploy?error=running");
  after(() => startRuns(runs));
  redirect("/deploy");
}

/** The week after this one. Given the week before, it does this one again. */
export async function goOn(form: FormData) {
  const officer = await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (!UUID.test(id)) redirect("/deploy");
  if (missingRunSettings().length) redirect("/deploy?error=setup");
  const next = await createNextWeek(id, officer.id);
  if (!next) redirect("/deploy?error=running");
  after(() => executeTestRun(next.id));
  redirect("/deploy");
}

export async function stopWeek(form: FormData) {
  await requireAdmin();
  const id = String(form.get("id") ?? "");
  if (UUID.test(id)) await stopTestRun(id);
  redirect("/deploy");
}
