import type { RankedLine, RankedSearch, TestStep } from "@operations/core";
import { searchCounts } from "@/lib/cost";
import { FoldAll } from "./fold-all";

const day = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

function options({ options: o }: RankedSearch) {
  return [
    o.from && o.to ? (o.from === o.to ? `on ${day(o.from)}` : `${day(o.from)} to ${day(o.to)}`) : o.from ? `from ${day(o.from)}` : o.to ? `up to ${day(o.to)}` : "",
    o.types?.join(", "), o.person && `by ${o.person}`, o.place && `in ${o.place}`, o.order === "newest" && "newest first", o.limit && o.limit !== 6 && `up to ${o.limit}`,
  ].filter((s): s is string => Boolean(s));
}

function Lines({ title, lines, sent }: { title: string; lines: RankedLine[]; sent?: boolean }) {
  return (
    <>
      <h3>{title} <span className="muted small">{lines.length}</span></h3>
      {lines.length === 0 ? <p className="muted small">None.</p> : (
        <table className="fate">
          <colgroup><col /><col className="why" /></colgroup>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id} className={sent ? "sent" : "lost"}>
                <td><span className="small muted">{l.label}{l.when && ` · ${day(l.when)}`}</span><br />{l.text || "(no text)"}</td>
                <td>{l.why}<br /><span className="small muted">{[l.words && `#${l.words} by words`, l.meaning && `#${l.meaning} by meaning`].filter(Boolean).join(", ")}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Every result of a run's combined searches: what the agent got, and what it never saw. */
export function SearchResults({ steps }: { steps: TestStep[] }) {
  const all = steps.flatMap((s) => (s.ranked ?? []).map((r) => ({ ...r, batch: s.batch })));
  if (!all.length) return null;
  const n = searchCounts(steps), made = all.filter((s) => s.kind === "search");
  const used = made.filter((s) => options(s).length > 0).length;
  return (
    <section className="group">
      <p className="searched">{n.searches} search{n.searches === 1 ? "" : "es"} in {n.wakes} wake-up{n.wakes === 1 ? "" : "s"}, <strong>{(n.searches / Math.max(1, n.wakes)).toFixed(1)} each</strong> <span className="muted small">· {used} used options{n.refused > 0 && ` · ${n.refused} more refused, over the limit`}</span></p>
      {([["Searches it made", made], ["Looking for anything related to new messages", all.filter((s) => s.kind === "related")]] as const).map(([title, list]) => (
        <div key={title} className="group">
          <h2>{title} <span className="muted small">{list.length}</span></h2>
          {list.length === 0 ? <p className="muted small">None yet.</p> : (
            <FoldAll>
              {list.map((s, i) => {
                const sent = s.found.filter((l) => l.sent), lost = s.found.filter((l) => !l.sent);
                return (
                  <details key={i} className="compared">
                    <summary>
                      {s.kind === "search" ? s.query ? `“${s.query}”` : "Listed without words" : s.query.replace(/\s+/g, " ").slice(0, 140)}{options(s).map((o) => <span key={o} className="opt">{o}</span>)}{" "}
                      <span className="muted small">{sent.length} sent, {lost.length} left out · {s.batch}</span>
                    </summary>
                    {s.note && <p className="small muted">{s.note}.</p>}
                    <Lines title="Went to the model" lines={sent} sent />
                    <Lines title="Left out" lines={lost} />
                  </details>
                );
              })}
            </FoldAll>
          )}
        </div>
      ))}
    </section>
  );
}
