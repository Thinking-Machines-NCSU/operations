import type { TestStep } from "@operations/core";
import { formatCost, runStats, wakeCounts } from "@/lib/cost";

const n = (x: number) => x.toLocaleString();
const share = (part: number | undefined, all: number | undefined) => (part === undefined || !all ? "" : `${Math.round((part / all) * 100)}%`);

/** What a run cost and why. */
export function RunStats({ steps, total }: { steps: TestStep[]; total: number | undefined }) {
  const { rows, search, hosts, model } = runStats(steps, total), wakes = wakeCounts(steps);
  if (!rows.length) return null;
  const all = total ?? model, sum = (k: "calls" | "fresh" | "repeated" | "written") => rows.reduce((a, r) => a + r[k], 0);
  return (
    <section className="group">
      <h2>Statistics</h2>
      <p className="small">
        {wakes.total} wakeups: {wakes.messages} for messages, {wakes.total - wakes.messages} to review its own work.{wakes.idle > 0 && ` ${wakes.idle} of the ${wakes.messages} for messages changed nothing and cost ${formatCost(wakes.idleCost)}.`}
      </p>
      <div className="table-scroll">
        <table className="stats">
          <thead><tr><th>What for</th><th>Calls</th><th>Read new</th><th>Read again</th><th>Written</th><th>Cost</th><th>Share</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{n(r.calls)}</td><td>{n(r.fresh)}</td><td>{n(r.repeated)}</td><td>{n(r.written)}</td><td>{formatCost(r.cost)}</td><td>{share(r.cost, all)}</td></tr>)}
            {search !== undefined && search > 0 && <tr><td>Search by meaning</td><td /><td /><td /><td /><td>{formatCost(search)}</td><td>{share(search, all)}</td></tr>}
          </tbody>
          <tfoot><tr><td>Total</td><td>{n(sum("calls"))}</td><td>{n(sum("fresh"))}</td><td>{n(sum("repeated"))}</td><td>{n(sum("written"))}</td><td>{formatCost(all)}</td><td /></tr></tfoot>
        </table>
      </div>
      <p className="muted small">Counted in tokens. &ldquo;Read again&rdquo; is what repeats from an earlier call, and costs a small part of the price.{hosts.length > 0 && ` Run by ${hosts.map(([name, calls]) => `${name} (${calls})`).join(", ")}.`}</p>
    </section>
  );
}
