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
