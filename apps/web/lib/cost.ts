import type { TestStep } from "@operations/core";

/** Dollars, with enough digits that a fraction of a cent is still readable. */
export function formatCost(cost: number | undefined) {
  if (cost === undefined) return "cost not reported";
  if (cost === 0) return "$0";
  return cost >= 1 ? `$${cost.toFixed(2)}` : `$${Number(cost.toPrecision(3)).toFixed(6)}`;
}

/** Model calls and total cost of one batch, i.e. one time the agent wakes up, however many messages it got. */
export function batchCost(steps: TestStep[]) {
  const calls = steps.filter((s) => s.usage);
  const known = calls.every((s) => s.usage!.cost !== undefined);
  return { calls: calls.length, cost: known ? calls.reduce((sum, s) => sum + s.usage!.cost!, 0) : undefined };
}

/** What a whole run's cost went on. Everything but the last line is the model; a part is undefined if a call's cost isn't known. */
export function costParts(steps: TestStep[], total: number | undefined) {
  const kind = (s: TestStep) => (s.text?.startsWith("Club brief") ? "brief" : s.batch.includes("daily review") ? "review" : "messages");
  const of = (k: string) => batchCost(steps.filter((s) => s.usage && kind(s) === k));
  const model = batchCost(steps).cost;
  return {
    model,
    parts: [["Handling messages", of("messages")], ["Daily reviews", of("review")], ["Daily briefs", of("brief")]] as const,
    vectors: total === undefined || model === undefined ? undefined : Math.max(0, Number((total - model).toFixed(9))),
  };
}

/** How often the agent searched. It wakes up once per batch of messages and for each daily review. */
export function searchCounts(steps: TestStep[]) {
  const wakes = [...new Set(steps.filter((s) => s.text?.startsWith("Input (")).map((s) => s.batch))];
  const calls = wakes.map((b) => steps.filter((s) => s.batch === b).flatMap((s) => s.toolCalls ?? []).filter((c) => c.name === "search"));
  // Past its limit of lookups, a search is refused.
  const refused = calls.flat().filter((c) => c.result.startsWith("No lookups left")).length;
  const perWake = calls.map((c) => c.filter((x) => !x.result.startsWith("No lookups left")).length);
  return { wakes: wakes.length, reviews: wakes.filter((b) => b.includes("daily review")).length, refused, searches: perWake.reduce((a, b) => a + b, 0), without: perWake.filter((n) => n === 0).length };
}

const LOOKING = ["search", "read", "save_reflection"];

/** How often the agent woke up, and how many times messages woke it without anything coming of it, with what those cost. */
export function wakeCounts(steps: TestStep[]) {
  const byBatch = new Map<string, TestStep[]>();
  for (const s of steps) byBatch.set(s.batch, [...(byBatch.get(s.batch) ?? []), s]);
  const wakes = [...byBatch].filter(([, all]) => all.some((s) => s.text?.startsWith("Input ("))), messages = wakes.filter(([batch]) => !/daily review|reflection$/.test(batch));
  const idle = messages.filter(([, all]) => !all.some((s) => s.toolCalls?.some((c) => !LOOKING.includes(c.name) && !c.result.startsWith("Error"))));
  // The day's brief is written on its first wakeup, whatever woke it.
  const { cost } = batchCost(idle.flatMap(([, all]) => all.filter((s) => !s.text?.startsWith("Club brief"))));
  return { total: wakes.length, messages: messages.length, idle: idle.length, idleCost: cost };
}

/** Where a run's money went: each kind of work, how much it read new and again, how much it wrote, and the hosts that ran it. */
export function runStats(steps: TestStep[], total: number | undefined) {
  const kind = (s: TestStep) => (s.text?.startsWith("Club brief") ? "Daily briefs" : s.text?.startsWith("Doc summary") ? "Doc summaries" : /reflection$/.test(s.batch) ? "Looking back" : s.batch.includes("daily review") ? "Daily reviews" : "New messages");
  const rows = new Map(["New messages", "Doc summaries", "Daily reviews", "Daily briefs", "Looking back"].map((k) => [k, { calls: 0, fresh: 0, repeated: 0, written: 0, cost: 0 as number | undefined }]));
  const hosts = new Map<string, number>();
  for (const s of steps) {
    if (!s.usage) continue;
    const r = rows.get(kind(s))!, { input, output, cachedInput = 0, cost, host } = s.usage;
    r.calls++; r.fresh += input - cachedInput; r.repeated += cachedInput; r.written += output;
    r.cost = r.cost === undefined || cost === undefined ? undefined : r.cost + cost;
    if (host) hosts.set(host, (hosts.get(host) ?? 0) + 1);
  }
  const list = [...rows].filter(([, r]) => r.calls > 0).map(([name, r]) => ({ name, ...r }));
  const model = list.reduce<number | undefined>((sum, r) => (sum === undefined || r.cost === undefined ? undefined : sum + r.cost), 0);
  return { rows: list, model, search: total === undefined || model === undefined ? undefined : Math.max(0, Number((total - model).toFixed(9))), hosts: [...hosts].sort((a, b) => b[1] - a[1]) };
}
