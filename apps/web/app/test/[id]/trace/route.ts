import { testRuns } from "@operations/core";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";

/** A run's whole step log as a file, for working out what it did. Without what each search ranked, which is most of its size. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  const [run] = /^[0-9a-f-]{36}$/.test(id) ? await getDb().select().from(testRuns).where(eq(testRuns.id, id)) : [];
  if (!run) return new Response("Not found", { status: 404 });
  const { steps, fromDate, toDate, model, channelIds, search, status, usage, messageCount, error } = run;
  const log = { fromDate, toDate, status, model, channelIds, search, usage, messageCount, error, steps: steps.map(({ ranked: _r, searches: _s, ...s }) => s) };
  return new Response(JSON.stringify(log, null, 1), { headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="run-${fromDate}-to-${toDate}.json"`, "Cache-Control": "no-store" } });
}
