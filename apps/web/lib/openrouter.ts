import "server-only";
import { testRuns } from "@operations/core";
import { desc, isNotNull, sql } from "drizzle-orm";
import { getDb } from "./db";

// What the club's own agent has cost, from OpenRouter. The balance needs a key of its own, which should be a
// management key that can only read billing. The key that pays for the agent can only see its own spending.

export type Balance = { left: number; spent: number; bought: number };

async function ask(path: string, key: string | undefined): Promise<Record<string, unknown> | null> {
  if (!key) return null;
  try {
    // Kept for five minutes, so opening Home doesn't wait for OpenRouter each time.
    const res = await fetch(`https://openrouter.ai/api/v1${path}`, { headers: { Authorization: `Bearer ${key}` }, next: { revalidate: 300 }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(String(res.status));
    return ((await res.json()) as { data?: Record<string, unknown> }).data ?? null;
  } catch (e) {
    console.error(`OpenRouter ${path} failed:`, e instanceof Error ? e.message : "unknown");
    return null;
  }
}
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Null if there's no billing key, or OpenRouter didn't answer. */
export async function balance(): Promise<Balance | null> {
  const data = await ask("/credits", process.env.OPENROUTER_BILLING_KEY);
  const bought = num(data?.total_credits), spent = num(data?.total_usage);
  return bought === null || spent === null ? null : { bought, spent, left: bought - spent };
}

/** Whether to leave room for the balance while it loads. */
export const hasBalance = () => Boolean(process.env.OPENROUTER_BILLING_KEY);

/** In dollars. Used when the agent's key has no monthly limit of its own in OpenRouter. */
const MONTHLY_BUDGET = 5;

/** What the club agent's own key has spent, and its budget for a month. Days are in UTC. */
export async function spent() {
  const key = await ask("/key", process.env.OPENROUTER_API_KEY);
  return { today: num(key?.usage_daily), week: num(key?.usage_weekly), month: num(key?.usage_monthly),
    budget: (key?.limit_reset === "monthly" && num(key.limit)) || MONTHLY_BUDGET };
}

export const dollars = (n: number) => (n > 0 && n < 0.01 ? "under $0.01" : `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`);

const PERIODS = [["today", "usage_daily"], ["this week", "usage_weekly"], ["this month", "usage_monthly"]] as const;

/** Everything about spending, in words, for an officer's agent. */
export async function spendingReport() {
  const [account, key, runs] = await Promise.all([
    balance(),
    ask("/key", process.env.OPENROUTER_API_KEY),
    getDb().select({ from: testRuns.fromDate, to: testRuns.toDate, live: testRuns.live, at: testRuns.createdAt, usage: testRuns.usage })
      .from(testRuns).where(isNotNull(testRuns.usage)).orderBy(desc(testRuns.createdAt)).limit(10),
  ]);
  const limit = num(key?.limit), left = num(key?.limit_remaining);
  const reset = typeof key?.limit_reset === "string" ? ` ${key.limit_reset}` : "";
  const periods = PERIODS.flatMap(([label, field]) => { const n = num(key?.[field]); return n === null ? [] : [`${label} ${dollars(n)}`]; });
  return [
    account ? `Balance: ${dollars(account.left)} left. Spent in total since the account started: ${dollars(account.spent)}, of ${dollars(account.bought)} bought.`
      : process.env.OPENROUTER_BILLING_KEY ? "Balance: OpenRouter didn't answer. Try again in a few minutes."
      : "Balance: not set up. An officer has to add OPENROUTER_BILLING_KEY to the app's settings.",
    periods.length > 0 && `The club agent's own key (UTC days): ${periods.join(", ")}.`,
    limit !== null ? `That key's limit: ${dollars(limit)}${reset}${left === null ? "" : `, ${dollars(left)} left`}.` : key && "That key has no spending limit of its own.",
    runs.length > 0 && `Latest runs:\n${runs.map((r) => `${r.at.toISOString().slice(0, 10)}: ${r.live ? "live run" : "test run"} over ${r.from} to ${r.to}, ${r.usage?.cost === undefined ? "cost not reported" : `$${r.usage.cost.toFixed(4)}`}`).join("\n")}`,
    "Numbers can be about five minutes old.",
  ].filter(Boolean).join("\n");
}
