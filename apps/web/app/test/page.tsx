import { testRuns } from "@operations/core";
import { desc } from "drizzle-orm";
import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { missingRunSettings } from "@/lib/agent/llm";
import { RUN_SOURCES } from "@/lib/agent/test-run";
import { formatCost } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { startTestRun } from "./actions";

// Runs start from this page's form, so its limit is the one that applies to them on Vercel.
export const maxDuration = 300;

const ERRORS: Record<string, string> = {
  input: "Pick at least one source and a valid date range.",
  range: "Keep the range to 31 days or less.",
  both: "A comparison can't be saved to the club's memory. Untick one of them.",
  running: "A run is already going. Wait for it, or open it below and stop it.",
};

export default async function TestPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireAdmin();
  const { error } = await searchParams;
  const missing = missingRunSettings();
  // Not the step logs: they run to megabytes each.
  const { id, fromDate, toDate, status, pairId, search, live, model, channelIds, usage } = testRuns;
  const runs = await getDb().select({ id, fromDate, toDate, status, pairId, search, live, model, channelIds, usage }).from(testRuns).orderBy(desc(testRuns.createdAt)).limit(30);
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10);

  return (
    <main>
      <header className="top">
        <h1>Test runs</h1>
        <Link href="/test/linear">Bring in Linear</Link>
      </header>
      <p className="muted">
        Replay a stretch of Discord, Drive and email through the agent in the order it happened. Messages posted within 15 minutes are handled together, or within an hour in #general. Results stay in a sandbox unless you save them to the club&apos;s memory.
      </p>
      {missing.length > 0 && (
        <p className="error" role="alert">Runs can&apos;t start here yet. This server is missing: {missing.join(", ")}.</p>
      )}
      {error && error !== "setup" && <p className="error" role="alert">{ERRORS[error] ?? "Something was off. Try again."}</p>}

      <form action={startTestRun} className="card run-form">
        <fieldset>
          <legend>Sources</legend>
          {Object.entries(RUN_SOURCES).map(([id, name]) => (
            <label key={id}><input type="checkbox" name="channel" value={id} defaultChecked /> {name}</label>
          ))}
        </fieldset>
        <label>From <input type="date" name="from" defaultValue={weekAgo} required /></label>
        <label>To <input type="date" name="to" defaultValue={today} required /></label>
        <label>Search
          <select name="search" defaultValue="combined">
            <option value="combined">Both together (new)</option>
            <option value="words">Regular only (words)</option>
            <option value="meaning">Vector only (meaning)</option>
            <option value="compare">Regular against vector (runs twice)</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" name="live" /> Save to the club&apos;s memory</label>
        <SubmitButton className="primary" pendingText="Starting…">Run</SubmitButton>
      </form>

      <h2>Past runs</h2>
      {runs.length === 0 && <p className="muted">None yet.</p>}
      <ul className="runs">
        {runs.map((r) => (
          <li key={r.id}>
            <Link href={`/test/${r.id}`}>
              {r.fromDate} → {r.toDate}
            </Link>{" "}
            <span className={`status ${r.status}`}>{r.status}</span>{" "}
            {r.pairId ? <Link className="small" href={`/test/compare/${r.pairId}`}>{r.search === "words" ? "regular" : "vector"} search, compare</Link> : <span className="small">{{ words: "regular", meaning: "vector", combined: "combined" }[r.search]} search</span>}{" "}
            {r.live && <span className="small">saved · </span>}
            <span className="muted small">
              {r.model} · {r.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}
              {r.usage ? ` · ${(r.usage.input + r.usage.output).toLocaleString()} tokens · ${formatCost(r.usage.cost)}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
