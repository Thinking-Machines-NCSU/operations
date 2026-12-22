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
