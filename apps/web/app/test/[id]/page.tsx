import { captures, testItems, testRuns, type Capture, type TestItem, type TestStep } from "@operations/core";
import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { RUN_SOURCES } from "@/lib/agent/test-run";
import { batchCost, formatCost } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { changesOnly } from "@/lib/drive/text";
import { stopRun } from "../actions";

const ROLE_LABELS: Record<string, string> = {
  president: "President", researcher: "Research", treasurer: "Treasurer",
  content_creator: "Content", marketing: "Marketing", events: "Events",
};
const when = (d: Date | null) =>
  d ? d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** The item plus a hover card showing the messages and doc sections it came from. */
function Item({ item, sources }: { item: TestItem; sources: Capture[] }) {
  const meta = [
    item.kind === "task" && item.date && `due ${item.date}`,
    item.kind === "event" && item.date && `${item.date}${item.startTime ? ` ${item.startTime}${item.endTime ? `–${item.endTime}` : ""}` : ""}`,
    item.location,
    item.role && ROLE_LABELS[item.role],
    item.assignee,
  ].filter(Boolean);
  return (
    <li className={`item${item.deletedAt ? " deleted" : ""}${item.done ? " done" : ""}`} tabIndex={0}>
      <span className="ref">{item.ref}</span> {item.title}
      {meta.length > 0 && <span className="muted small"> · {meta.join(" · ")}</span>}
      {item.notes && <div className="small muted notes">{item.notes}</div>}
      <div className="source-card" role="tooltip">
        <div className="small muted">From {sources.length} source{sources.length === 1 ? "" : "s"}</div>
        {sources.map((s) => (
          <blockquote key={s.id}>
            <div className="small"><strong>{s.author}</strong> <span className="muted">{s.context} · {when(s.postedAt)}</span></div>
            <div className="msg">{changesOnly(s.text)}</div>
            {s.url && <a className="small" href={s.url} target="_blank" rel="noreferrer">{s.source === "google_drive" ? "Open in Drive" : "Open in Discord"}</a>}
          </blockquote>
        ))}
      </div>
    </li>
  );
}

function Step({ step }: { step: TestStep }) {
  const isInput = step.text?.startsWith("Input (");
  return (
    <div className="step">
      {isInput ? (
        <details><summary className="muted small">{step.text!.split("\n")[0]} (show full input)</summary><pre>{step.text}</pre></details>
      ) : (
        <>
          {step.reasoning && <details><summary className="muted small">Reasoning</summary><pre>{step.reasoning}</pre></details>}
          {step.toolCalls?.map((c, i) => (
            <div key={i} className="call">
              <code>{c.name}</code> <span className={c.result.startsWith("Error") ? "error small" : "muted small"}>→ {c.result}</span>
              <pre>{JSON.stringify(c.args, null, 1)}</pre>
            </div>
          ))}
          {step.text?.startsWith("Club brief") ? (
            <details><summary className="muted small">{step.text.split(":\n")[0]}</summary><pre>{step.text.slice(step.text.indexOf("\n") + 1)}</pre></details>
          ) : step.text && <p className="small">{step.text}</p>}
          {step.error && <p className="error small">{step.error}</p>}
          {step.usage && <div className="muted small">{step.usage.input.toLocaleString()} in ({(step.usage.cachedInput ?? 0).toLocaleString()} cached) · {step.usage.output.toLocaleString()} out · {formatCost(step.usage.cost)}</div>}
        </>
      )}
    </div>
  );
}

export default async function TestRunPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [run] = await db.select().from(testRuns).where(eq(testRuns.id, id));
  if (!run) notFound();
  const items = await db.select().from(testItems).where(eq(testItems.runId, id)).orderBy(asc(testItems.date), asc(testItems.createdAt));
  const sourceIds = [...new Set(items.flatMap((i) => i.sourceIds))];
  const sourceRows = sourceIds.length ? await db.select().from(captures).where(inArray(captures.id, sourceIds)) : [];
  const byId = new Map(sourceRows.map((c) => [c.id, c]));
  const srcs = (i: TestItem) => i.sourceIds.map((s) => byId.get(s)).filter((c): c is Capture => Boolean(c)).sort((a, b) => (a.postedAt?.getTime() ?? 0) - (b.postedAt?.getTime() ?? 0));

  const live = items.filter((i) => !i.deletedAt);
  const sections: [string, TestItem[]][] = [
    ["Tasks", live.filter((i) => i.kind === "task")],
    ["Calendar", live.filter((i) => i.kind === "event")],
    ["Memory", live.filter((i) => i.kind === "memory")],
    ["Deleted by the agent", items.filter((i) => i.deletedAt)],
  ];
  const batches = [...new Set(run.steps.map((s) => s.batch))];
  const costs = new Map(batches.map((b) => [b, batchCost(run.steps.filter((s) => s.batch === b))]));
  const billed = [...costs.values()].filter((c) => c.calls > 0);
  const batchTotal = billed.reduce<number | undefined>((sum, c) => (sum === undefined || c.cost === undefined ? undefined : sum + c.cost), 0);
  const totalMessages = run.messageCount ? Object.values(run.messageCount).reduce((a, b) => a + b, 0) : null;

  return (
    <main className="wide">
      {run.status === "running" && <AutoRefresh />}
      <header className="top">
        <h1>{run.fromDate} → {run.toDate}</h1>
        <Link href="/test">All runs</Link>
      </header>
      <p className="muted small">
        <span className={`status ${run.status}`}>{run.status}</span> · {run.model} · {run.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}
        {totalMessages !== null && ` · ${totalMessages} messages`}
        {run.usage && ` · ${run.usage.input.toLocaleString()} in (${run.usage.cachedInput.toLocaleString()} cached) / ${run.usage.output.toLocaleString()} out tokens`}
      </p>
      {billed.length > 0 && (
        <p>
          <strong>{formatCost(batchTotal === undefined ? undefined : batchTotal / billed.length)}</strong> per batch on average
          <span className="muted small"> · {formatCost(batchTotal)} for {billed.length} batch{billed.length === 1 ? "" : "es"}</span>
        </p>
      )}
      {run.error && <p className="error">{run.error}</p>}
      {run.status === "running" && (
        <form action={stopRun}>
          <input type="hidden" name="id" value={run.id} />
          <SubmitButton pendingText="Stopping…">Stop</SubmitButton> <span className="muted small">Working… this page updates itself.</span>
        </form>
      )}

      <div className="cols">
        <section>
          {sections.map(([title, list]) => (list.length > 0 || title !== "Deleted by the agent") && (
            <div key={title} className="group">
              <h2>{title} <span className="muted small">{list.length}</span></h2>
              {list.length === 0 ? <p className="muted small">Nothing yet.</p> : <ul className="items">{list.map((i) => <Item key={i.id} item={i} sources={srcs(i)} />)}</ul>}
            </div>
          ))}
        </section>
        <section className="log">
          <h2>Step log</h2>
          {batches.length === 0 && <p className="muted small">Importing messages…</p>}
          {batches.map((b) => (
            <details key={b} open={run.status === "running" && b === batches[batches.length - 1]}>
              <summary>{b} <span className="muted small">({run.messageCount?.[b] ?? "?"} messages · {costs.get(b)!.calls} calls · {formatCost(costs.get(b)!.cost)})</span></summary>
              {run.steps.filter((s) => s.batch === b).map((s, i) => <Step key={i} step={s} />)}
            </details>
          ))}
        </section>
      </div>
    </main>
  );
}
