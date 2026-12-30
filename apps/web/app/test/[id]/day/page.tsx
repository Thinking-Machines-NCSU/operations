import { testRuns } from "@operations/core";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FoldAll } from "@/components/fold-all";
import { requireAdmin } from "@/lib/admin";
import { batchCost, formatCost } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { describeCall, lookupsIn, wakeups, type Turn, type Verdict, type Wakeup } from "@/lib/wakeups";

const NAMES: [Verdict, string][] = [["used", "used"], ["led", "led to a read"], ["unused", "never cited"], ["known", "nothing new"], ["nothing", "found nothing"], ["refused", "refused"]];

/** A result, with the lines it hadn't seen before marked. */
function Result({ text, fresh }: { text: string; fresh?: Set<string> }) {
  return (
    <pre className="got">
      {text.split("\n").map((l, i) => {
        const ref = /^([mdtef]\d+)\b/.exec(l)?.[1];
        return <span key={i} className={ref && fresh?.has(ref) ? "fresh" : undefined}>{l}{"\n"}</span>;
      })}
    </pre>
  );
}

function TurnView({ turn: { step, n, calls } }: { turn: Turn }) {
  const brief = step.text?.startsWith("Club brief");
  return (
    <div className="turn">
      <h3>{brief ? "Daily brief, rewritten" : n ? `Call ${n}` : "Note"} {step.usage && <span className="muted small">{formatCost(step.usage.cost)} · {step.usage.output.toLocaleString()} tokens written</span>}</h3>
      {step.reasoning && <details><summary className="muted small">What it was thinking</summary><pre className="got">{step.reasoning}</pre></details>}
      {calls.map(({ call, lookup }, i) => (
        <div key={i} className="asked">
          {lookup ? (
            <details>
              <summary>{lookup.asked} <span className={`verdict ${lookup.verdict}`}>{lookup.why}</span></summary>
              <Result text={call.result} fresh={lookup.refs} />
            </details>
          ) : (
            <details>
              <summary><strong>{call.name.replaceAll("_", " ")}</strong> <span className={call.result.startsWith("Error") ? "error small" : "small"}>{call.result}</span></summary>
              <pre className="got">{JSON.stringify(call.args, null, 1)}</pre>
            </details>
          )}
        </div>
      ))}
      {step.text && (brief ? <details><summary className="muted small">The brief</summary><pre className="got">{step.text.slice(step.text.indexOf("\n") + 1)}</pre></details> : <p className="said">{step.text}</p>)}
      {step.error && <p className="error small">{step.error}</p>}
    </div>
  );
}

function WakeupView({ w, day }: { w: Wakeup; day: string }) {
  const cost = batchCost(w.turns.map((t) => t.step)), looked = lookupsIn([w]).length;
  return (
    <section className="wakeup">
      <h2>{w.batch.slice(day.length).replace(/^,?\s*/, "").replace(/^d/, "D")} <span className="muted small">{cost.calls} call{cost.calls === 1 ? "" : "s"} · {looked} lookup{looked === 1 ? "" : "s"} · {formatCost(cost.cost)}</span></h2>
      <FoldAll>
        {w.fresh && (w.review
          ? <details><summary className="small">The day&apos;s messages, once more</summary><pre className="got">{w.fresh}</pre></details>
          : <pre className="got new">{w.fresh}</pre>)}
        {w.related && <details><summary className="small">Possibly related, added automatically</summary><pre className="got">{w.related}</pre></details>}
        {w.input && <details><summary className="muted small">Everything it was given ({Math.round(w.input.length / 4).toLocaleString()} tokens or so, plus the rules and the brief)</summary><pre className="got">{w.input}</pre></details>}
        {w.turns.map((t, i) => <TurnView key={i} turn={t} />)}
      </FoldAll>
    </section>
  );
}

/** One day of a run, played back: what the agent was given, what it asked for, and whether that was any use. */
export default async function DayPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ on?: string }> }) {
  await requireAdmin();
  const { id } = await params, { on } = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [run] = await getDb().select().from(testRuns).where(eq(testRuns.id, id));
  if (!run) notFound();
  const days = [...new Set(run.steps.map((s) => s.batch.slice(0, 10)))].sort();
  const day = days.find((d) => d === on) ?? days[0];
  const all = day ? wakeups(run.steps.filter((s) => s.batch.startsWith(day))) : [];
  const looked = lookupsIn(all), count = (v: Verdict) => looked.filter((l) => l.verdict === v).length;
  return (
    <main className="wide">
      <header className="top"><h1>Conversations</h1><Link href={`/test/${id}`}>Back to the run</Link></header>
      <nav className="days">{days.map((d) => <Link key={d} href={`/test/${id}/day?on=${d}`} aria-current={d === day ? "page" : undefined}>{Number(d.slice(5, 7))}/{Number(d.slice(8))}</Link>)}</nav>
      {!day ? <p className="muted">Nothing yet.</p> : (
        <>
          <p><strong>{looked.length} lookup{looked.length === 1 ? "" : "s"}</strong>{looked.length > 0 && <> · {NAMES.filter(([v]) => count(v)).map(([v, name]) => `${count(v)} ${name}`).join(" · ")}</>}</p>
          <p className="muted small">“Used” means it cited something the lookup showed it. “Never cited” isn&apos;t always a waste: it may have confirmed there was nothing to do. Its thinking usually says. Lines with a bar are new to it.</p>
          {all.map((w) => <WakeupView key={w.batch} w={w} day={day} />)}
        </>
      )}
    </main>
  );
}
