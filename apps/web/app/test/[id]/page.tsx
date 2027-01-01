import { clubItems, clubReflections, replyDrafts, testRuns, type ClubItem, type TestStep } from "@operations/core";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { KeepGoing } from "@/components/keep-going";
import { ClubItemRow } from "@/components/club-item";
import { RunStats } from "@/components/run-stats";
import { ToolCall } from "@/components/tool-call";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { ownedBy } from "@/lib/agent/lookup";
import { nextWeek, weeksAround } from "@/lib/agent/next-week";
import { RUN_SOURCES } from "@/lib/agent/test-run";
import { batchCost, formatCost } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";
import { startNextWeek, stopRun } from "../actions";

function Step({ step }: { step: TestStep }) {
  const isInput = step.text?.startsWith("Input (");
  return (
    <div className="step">
      {isInput ? (
        <details><summary className="muted small">{step.text!.split("\n")[0]} (show full input)</summary><pre>{step.text}</pre></details>
      ) : (
        <>
          {step.reasoning && <details><summary className="muted small">Reasoning</summary><pre>{step.reasoning}</pre></details>}
          {step.toolCalls?.map((c, i) => <ToolCall key={i} call={c} />)}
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

/** Continuing a paused run happens here. */
export const maxDuration = 300;

export default async function TestRunPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [run] = await db.select().from(testRuns).where(eq(testRuns.id, id));
  if (!run) notFound();
  const items = await db.select().from(clubItems).where(ownedBy(run.live ? null : id)).orderBy(asc(clubItems.date), asc(clubItems.createdAt));
  const srcs = await itemSources(items);
  const replies = await db.select().from(replyDrafts).where(and(eq(replyDrafts.runId, id), eq(replyDrafts.status, "draft"))).orderBy(asc(replyDrafts.createdAt));

  const reflections = await db.select().from(clubReflections).where(ownedBy(run.live ? null : id, clubReflections)).orderBy(asc(clubReflections.day), asc(clubReflections.createdAt));

  const weeks = await weeksAround(id), next = nextWeek(run);

  // After the first week, what this one added comes first.
  const added = (i: ClubItem) => weeks.before.length > 0 && (i.createdInBatch ?? "") >= run.fromDate;
  const live = items.filter((i) => !i.deletedAt).sort((a, b) => Number(added(b)) - Number(added(a)));
  const sections: [string, ClubItem[]][] = [
    ["Tasks", live.filter((i) => i.kind === "task")],
    ["Calendar", live.filter((i) => i.kind === "event")],
    ["Standing rules", live.filter((i) => i.standing)],
    ["Memory", live.filter((i) => i.kind === "memory" && !i.standing)],
    ["Deleted", items.filter((i) => i.deletedAt)],
  ];
  const batches = [...new Set(run.steps.map((s) => s.batch))];
  const costs = new Map(batches.map((b) => [b, batchCost(run.steps.filter((s) => s.batch === b))]));
  const billed = [...costs.values()].filter((c) => c.calls > 0);
  const batchTotal = billed.reduce<number | undefined>((sum, c) => (sum === undefined || c.cost === undefined ? undefined : sum + c.cost), 0);
  const totalMessages = run.messageCount ? Object.values(run.messageCount).reduce((a, b) => a + b, 0) : null;

  return (
    <main className="wide">
      {run.status === "running" && <AutoRefresh />}
      {run.status === "running" && run.pausedAt && <KeepGoing key={run.pausedAt.toISOString()} id={run.id} />}
      <header className="top">
        <h1>{run.fromDate} → {run.toDate}</h1>
        <span>{run.pairId && <><Link href={`/test/compare/${run.pairId}`}>Compare searches</Link> · </>}<Link href="/test">All runs</Link></span>
      </header>
      <p className="muted small">
        <span className={`status ${run.status}`}>{run.status}</span>{run.live && <> · <Link href="/memory">saved to the club&apos;s memory</Link>, with replies on their tasks</>} · {run.model} · {run.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}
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
          <SubmitButton pendingText="Stopping…">Stop</SubmitButton> <span className="muted small">Working… keep this page open: a long run continues from here.</span>
        </form>
      )}

      {(weeks.before.length > 0 || weeks.after.length > 0 || next) && (
        <div className="card weeks">
          {weeks.before.length > 0 && <p className="small">Week {weeks.before.length + 1}. It goes on from <Link href={`/test/${weeks.before.at(-1)!.id}`}>{weeks.before.at(-1)!.fromDate} → {weeks.before.at(-1)!.toDate}</Link>. All {weeks.before.length + 1} weeks so far: {formatCost(weeks.cost)}.</p>}
          {weeks.after.length > 0 && <p className="small">Went on to {weeks.after.map((r, i) => <span key={r.id}>{i > 0 && ", "}<Link href={`/test/${r.id}`}>{r.fromDate} → {r.toDate}{weeks.after.length > 1 && ` (try ${i + 1})`}</Link></span>)}.</p>}
          {next && (
            <form action={startNextWeek}>
              <input type="hidden" name="id" value={run.id} />
              <SubmitButton className={weeks.after.length ? undefined : "primary"} pendingText="Starting…">{weeks.after.length ? "Do the next week again" : `Go on: ${next.from} → ${next.to}`}</SubmitButton>
            </form>
          )}
          {weeks.before.length > 0 && run.status !== "running" && (
            <form action={startNextWeek}>
              <input type="hidden" name="id" value={weeks.before.at(-1)!.id} />
              <SubmitButton pendingText="Starting…">Do this week again</SubmitButton>
            </form>
          )}
        </div>
      )}

      <RunStats steps={run.steps} total={run.usage?.cost} />

      <div className="cols">
        <section>
          {sections.map(([title, list]) => (list.length > 0 || title !== "Deleted") && (
            <div key={title} className="group">
              <h2>{title} <span className="muted small">{list.length}{title !== "Deleted" && list.some(added) && `, ${list.filter(added).length} new this week, shown first`}</span></h2>
              {list.length === 0 ? <p className="muted small">Nothing yet.</p> : <ul className="items">{list.map((i) => <ClubItemRow key={i.id} item={i} sources={srcs(i)} />)}</ul>}
            </div>
          ))}
          {reflections.length > 0 && (
            <div className="group">
              <h2>What it learned <span className="muted small">{reflections.length} reflection{reflections.length === 1 ? "" : "s"}</span></h2>
              <ul className="items">{reflections.at(-1)!.lessons.map((l) => <li key={l} className="item">{l}</li>)}</ul>
              {reflections.map((r) => (
                <details key={r.id} className="card">
                  <summary>{r.kind === "week" ? "Week ending" : "Semester ending"} {r.day}</summary>
                  <div className="notes small">{r.text || "Nothing to say."}</div>
                </details>
              ))}
            </div>
          )}
          {replies.length > 0 && (
            <div className="group">
              <h2>Reply drafts <span className="muted small">{replies.length} · a test run&apos;s replies can&apos;t be sent</span></h2>
              {replies.map((r) => (
                <details key={r.id} className="card reply">
                  <summary>{r.subject} <span className="muted small">· to {r.to.join(", ")}</span></summary>
                  <div className="msg final">{r.text}</div>
                </details>
              ))}
            </div>
          )}
        </section>
        <section className="log">
          <h2>Step log</h2>
          {batches.length > 0 && <p><Link href={`/test/${id}/day`}>Play it back day by day</Link> · <a href={`/ops/test/${id}/trace`} download>Download the log</a></p>}
          {batches.length === 0 && <p className="muted small">Importing messages…</p>}
          {batches.map((b) => (
            <details key={b} open={run.status === "running" && b === batches[batches.length - 1]}>
              <summary>{b} <span className="muted small">({run.messageCount?.[b] !== undefined && `${run.messageCount[b]} messages · `}{costs.get(b)!.calls} calls · {formatCost(costs.get(b)!.cost)})</span></summary>
              {run.steps.filter((s) => s.batch === b).map((s, i) => <Step key={i} step={s} />)}
            </details>
          ))}
        </section>
      </div>
    </main>
  );
}
