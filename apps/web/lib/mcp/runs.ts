import "server-only";
import { testRuns, type TestStep } from "@operations/core";
import { desc, eq, getTableColumns } from "drizzle-orm";
import { RUN_SOURCES } from "../agent/test-run";
import { batchCost, formatCost, runStats, wakeCounts } from "../cost";
import { getDb } from "../db";
import { removeSecrets } from "../private";
import { ToolError } from "./read";

// The agent's test runs, for an admin's own agent: what it was given, thought and did. Only for reading.

const PAGE_CHARS = 30_000;
const MAX_FOUND = 30;

/** A run's log can be megabytes, so lists leave it out. */
const { steps: _steps, ...withoutSteps } = getTableColumns(testRuns);
type Run = typeof testRuns.$inferSelect;
const nameOf = (r: Omit<Run, "steps">) => `${r.id} ${r.fromDate} → ${r.toDate} · ${r.status} · ${r.usage ? formatCost(r.usage.cost) : "no cost yet"}${r.live ? " · saved for real" : ""}`;

export async function listRuns(limit: number) {
  const rows = await getDb().select(withoutSteps).from(testRuns).orderBy(desc(testRuns.createdAt)).limit(limit);
  return rows.map((r) => `${nameOf(r)} · started ${r.createdAt.toISOString().slice(0, 16)}Z · ${r.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}${r.error ? `\n  Error: ${r.error}` : ""}`).join("\n") || "No test runs yet.";
}

async function findRun(asked: string) {
  const id = asked === "latest" ? asked : (/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/.exec(asked)?.[0] ?? "");
  const [run] = id === "latest"
    ? await getDb().select().from(testRuns).orderBy(desc(testRuns.createdAt)).limit(1)
    : id ? await getDb().select().from(testRuns).where(eq(testRuns.id, id)) : [];
  if (!run) throw new ToolError("No such run. list_test_runs shows their ids.");
  return run;
}

/** Steps by wakeup, in the order they happened. */
const wakeupsOf = (steps: TestStep[]) => [...new Set(steps.map((s) => s.batch))].map((batch, i) => ({ n: i + 1, batch, steps: steps.filter((s) => s.batch === batch) }));

const didIn = (steps: TestStep[]) => steps.flatMap((s) => s.toolCalls ?? []).map((c) => (c.result.startsWith("Error") ? `${c.name} failed` : ["search", "read"].includes(c.name) ? c.name : c.result.split("\n")[0]!.slice(0, 100)));

function stepText(s: TestStep) {
  const u = s.usage;
  return [
    u && `## Model call: ${u.input} tokens in (${u.cachedInput ?? 0} cached), ${u.output} out, ${formatCost(u.cost)}${u.host ? `, run by ${u.host}` : ""}`,
    s.reasoning && `Thinking:\n${s.reasoning}`,
    s.text,
    ...(s.toolCalls ?? []).map((c) => `Tool ${c.name} ${JSON.stringify(c.args)}\n→ ${c.result}`),
    s.error && `Error: ${s.error}`,
  ].filter(Boolean).join("\n\n");
}

function page(text: string, n: number) {
  const pages = Math.max(1, Math.ceil(text.length / PAGE_CHARS));
  if (n > pages) throw new ToolError(`There ${pages === 1 ? "is only 1 page" : `are only ${pages} pages`}.`);
  return (pages > 1 ? `Page ${n} of ${pages}\n\n` : "") + text.slice((n - 1) * PAGE_CHARS, n * PAGE_CHARS);
}

function summary(run: Run) {
  const s = runStats(run.steps, run.usage?.cost), w = wakeCounts(run.steps);
  return [
    `${nameOf(run)}\nModel: ${run.model}. Reads: ${run.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}.${run.error ? `\nError: ${run.error}` : ""}`,
    `# Cost (tokens: new input / cached input / output)\n${s.rows.map((r) => `${r.name}: ${r.calls} calls, ${r.fresh} / ${r.repeated} / ${r.written}, ${formatCost(r.cost)}`).join("\n")}${s.search !== undefined ? `\nSearch by meaning: ${formatCost(s.search)}` : ""}${s.hosts.length ? `\nHosts: ${s.hosts.map(([h, n]) => `${h} (${n})`).join(", ")}` : ""}`,
    `${w.total} wakeups, ${w.messages} for messages. ${w.idle} of those changed nothing and cost ${formatCost(w.idleCost)}.`,
    `# Wakeups\n${wakeupsOf(run.steps).map((b) => { const c = batchCost(b.steps), did = didIn(b.steps), errors = b.steps.filter((x) => x.error).length; return `${b.n}. ${b.batch} · ${c.calls} calls · ${formatCost(c.cost)}${errors ? ` · ${errors} errors` : ""}${did.length ? ` · ${did.join("; ")}` : " · nothing"}`; }).join("\n") || "(none yet)"}`,
  ].join("\n\n");
}

function found(run: Run, words: string) {
  const want = words.toLowerCase(), lines: string[] = [];
  let more = 0;
  for (const b of wakeupsOf(run.steps)) for (const line of b.steps.map(stepText).join("\n").split("\n")) {
    const at = line.toLowerCase().indexOf(want);
    if (at < 0) continue;
    if (lines.length < MAX_FOUND) lines.push(`${b.n}. ${b.batch}: ${at > 120 ? "…" : ""}${line.slice(Math.max(0, at - 120), at + want.length + 180)}`);
    else more++;
  }
  return lines.length ? `${lines.join("\n")}${more ? `\n(${more} more)` : ""}` : "Nothing in this run's log has those words.";
}

export async function readRun(o: { run: string; wakeup?: number; find?: string; page: number }) {
  const run = await findRun(o.run);
  let text: string;
  if (o.wakeup) {
    const all = wakeupsOf(run.steps), b = all[o.wakeup - 1];
    if (!b) throw new ToolError(`This run has ${all.length} wakeups.`);
    text = `Wakeup ${b.n} of ${all.length}: ${b.batch}\n\n${b.steps.map(stepText).join("\n\n")}`;
  } else text = o.find ? found(run, o.find) : summary(run);
  // Logins are never saved from docs, but the log quotes email and Discord too.
  return page(removeSecrets(text), o.page);
}
