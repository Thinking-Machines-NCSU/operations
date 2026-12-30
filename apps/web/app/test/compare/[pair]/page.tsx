import { clubItems, testRuns, type ClubItem, type FoundLine, type SearchLog, type SearchMode } from "@operations/core";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { ClubItemRow } from "@/components/club-item";
import { FoldAll } from "@/components/fold-all";
import { KeepGoing } from "@/components/keep-going";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { costParts, formatCost, searchCounts } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";
import { stopBoth } from "../../actions";

export const maxDuration = 300;

const NAMES: Record<SearchMode, string> = { words: "Regular search", meaning: "Vector search" };
const MODES = ["words", "meaning"] as const;

/** Two runs word things differently, so items count as the same if they're the same kind and share a source or a title. */
const same = (a: ClubItem, b: ClubItem) => a.kind === b.kind && (a.title.toLowerCase() === b.title.toLowerCase() || a.sourceIds.some((s) => b.sourceIds.includes(s)));

function Found({ lines, other }: { lines: FoundLine[]; other: FoundLine[] }) {
  if (!lines.length) return <p className="muted small">Found nothing.</p>;
  return (
    <ol className="found">
      {lines.map((l) => {
        const only = !other.some((o) => o.id === l.id);
        return <li key={l.id} className={only ? "only" : undefined}><span className="small muted">{l.label}{only && <b> · only here</b>}</span><br />{l.text || "(no text)"}</li>;
      })}
    </ol>
  );
}

export default async function ComparePage({ params }: { params: Promise<{ pair: string }> }) {
  await requireAdmin();
  const { pair } = await params;
  if (!/^[0-9a-f-]{36}$/.test(pair)) notFound();
  const db = getDb();
  const found = await db.select().from(testRuns).where(eq(testRuns.pairId, pair));
  const runs = MODES.map((m) => found.find((r) => r.search === m));
  const [words, meaning] = runs;
  if (!words || !meaning) notFound();
  const items = await db.select().from(clubItems).where(and(inArray(clubItems.runId, [words.id, meaning.id]), isNull(clubItems.deletedAt))).orderBy(asc(clubItems.kind), asc(clubItems.date), asc(clubItems.createdAt));
  const srcs = await itemSources(items);
  const running = [words, meaning].filter((r) => r.status === "running");

  // Both runs often ask the same thing at the same point, which would show twice.
  const searches = new Map<string, SearchLog & { batch: string; by: SearchMode[] }>();
  for (const [mode, run] of [["words", words], ["meaning", meaning]] as const) for (const step of run.steps) for (const s of step.searches ?? []) {
    const key = `${s.kind}|${step.batch}|${s.text.toLowerCase()}`;
    const had = searches.get(key);
    if (had) { if (!had.by.includes(mode)) had.by.push(mode); } else searches.set(key, { ...s, batch: step.batch, by: [mode] });
  }
  // In the order things happened, with the searches of one wake-up together.
  const order = [...new Set([...words.steps.map((s) => s.batch), ...meaning.steps.map((s) => s.batch)])].sort((a, b) => a.slice(0, 10).localeCompare(b.slice(0, 10)) || Number(a.includes("daily review")) - Number(b.includes("daily review")));
  const all = [...searches.values()].sort((a, b) => order.indexOf(a.batch) - order.indexOf(b.batch));
  const differs = (s: SearchLog) => s.words.some((w) => !s.meaning.some((m) => m.id === w.id)) || s.meaning.some((m) => !s.words.some((w) => w.id === m.id));
  const groups = [["Searches it made", all.filter((s) => s.kind === "search")], ["Looking for anything related to new messages", all.filter((s) => s.kind === "related")]] as const;

  return (
    <main className="wide">
      {running.length > 0 && <AutoRefresh />}
      {running.map((r) => r.pausedAt && <KeepGoing key={r.id + r.pausedAt.toISOString()} id={r.id} />)}
      <header className="top">
        <h1>{words.fromDate} → {words.toDate}</h1>
        <Link href="/test">All runs</Link>
      </header>
      <p className="muted">The same days, replayed once with each kind of search. The model varies a little every time, so some differences in the tasks are chance. The searches below are a fairer comparison: both kinds got the same question.</p>
      {running.length > 0 && (
        <form action={stopBoth}>
          {running.map((r) => <input key={r.id} type="hidden" name="id" value={r.id} />)}
          <SubmitButton pendingText="Stopping…">Stop both</SubmitButton> <span className="muted small">Working… keep this page open: a long run continues from here.</span>
        </form>
      )}

      <div className="cols">
        {([["words", words], ["meaning", meaning]] as const).map(([mode, run]) => {
          const mine = items.filter((i) => i.runId === run.id), others = items.filter((i) => i.runId !== run.id);
          const cost = costParts(run.steps, run.usage?.cost);
          const n = searchCounts(run.steps);
          const total = Object.keys(run.messageCount ?? {}).length;
          const list = (only: boolean) => mine.filter((i) => !others.some((o) => same(i, o)) === only);
          return (
            <section key={run.id} className="group" data-search={run.search}>
              <h2>{NAMES[mode]}</h2>
              <p className="muted small"><span className={`status ${run.status}`}>{run.status}</span>{total > 0 && ` · ${run.batchesDone} of ${total} batches`} · <Link href={`/test/${run.id}`}>Step log</Link></p>
              <details className="spent" open>
                <summary>{formatCost(run.usage?.cost)} <span className="muted small">for the whole run</span></summary>
                <table><tbody>
                  <tr><th>DeepSeek</th><td>{cost.model === undefined ? "not reported" : formatCost(cost.model)}</td></tr>
                  {cost.parts.map(([name, c]) => <tr key={name} className="muted"><th>{name}, {c.calls} call{c.calls === 1 ? "" : "s"}</th><td>{formatCost(c.cost)}</td></tr>)}
                  <tr><th>Turning text into vectors</th><td>{formatCost(cost.vectors)}</td></tr>
                </tbody></table>
              </details>
              {n.wakes > 0 && (
                <p className="searched">
                  {n.searches} search{n.searches === 1 ? "" : "es"} in {n.wakes} wake-up{n.wakes === 1 ? "" : "s"}, <strong>{(n.searches / n.wakes).toFixed(1)} each</strong>
                  <span className="muted small"> · {n.wakes - n.reviews} for messages, {n.reviews} daily review{n.reviews === 1 ? "" : "s"} · {n.without} without a search</span>
                </p>
              )}
              {run.error && <p className="error">{run.error}</p>}
              {([["Only here", list(true)], ["In both", list(false)]] as const).map(([title, rows]) => (
                <details key={title} open={title === "Only here"}>
                  <summary>{title} <span className="muted small">{rows.length}</span></summary>
                  <ul className="items">{rows.map((i) => <ClubItemRow key={i.id} item={i} sources={srcs(i)} />)}</ul>
                </details>
              ))}
            </section>
          );
        })}
      </div>

      {groups.map(([title, list]) => (
        <section key={title} className="group">
          <h2>{title} <span className="muted small">{list.length}, {list.filter(differs).length} with different results{list.length > 0 && ` · regular found nothing ${list.filter((s) => !s.words.length).length} times, vector ${list.filter((s) => !s.meaning.length).length}`}</span></h2>
          {list.length === 0 && <p className="muted small">None yet.</p>}
          {list.length > 0 && <FoldAll>{list.map((s, i) => (
            <details key={i} className="compared">
              <summary>{s.kind === "search" ? `“${s.text}”` : s.text.replace(/\s+/g, " ").slice(0, 140)} <span className="muted small">{s.batch}{s.kind === "search" && s.by.length === 1 && ` · asked in the ${s.by[0] === "words" ? "regular" : "vector"} run`}{!differs(s) && " · same results"}</span></summary>
              <div className="cols">{MODES.map((m) => <div key={m}><h3>{NAMES[m]}</h3><Found lines={s[m]} other={s[m === "words" ? "meaning" : "words"]} /></div>)}</div>
            </details>
          ))}</FoldAll>}
        </section>
      ))}
    </main>
  );
}
