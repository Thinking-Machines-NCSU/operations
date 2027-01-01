import { clubItems, clubReflections, replyDrafts, testRuns, type ClubItem } from "@operations/core";
import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { KeepGoing } from "@/components/keep-going";
import { ClubItemRow } from "@/components/club-item";
import { RunReader } from "@/components/run-reader";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { ownedBy } from "@/lib/agent/lookup";
import { nextWeek, weeksAround } from "@/lib/agent/next-week";
import { RUN_SOURCES } from "@/lib/agent/test-run";
import { formatCost, wakeCounts } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";
import { runView } from "@/lib/run-view";
import { startNextWeek, stopRun } from "../actions";

/** Continuing a paused run happens here. */
export const maxDuration = 300;

const short = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export default async function TestRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ day?: string }> }) {
  await requireAdmin();
  const { id } = await params, { day: asked } = await searchParams;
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
  const days = [...new Set(run.steps.map((s) => s.batch.slice(0, 10)))].sort(), running = run.status === "running";
  const day = days.find((d) => d === asked) ?? (running ? days.at(-1) : days[0]) ?? run.fromDate;
  // Only the day being read: a week's log runs to megabytes.
  const wakeups = runView(run.steps).filter((w) => w.day === day);
  const woke = wakeCounts(run.steps), messages = run.messageCount ? Object.values(run.messageCount).reduce((a, b) => a + b, 0) : null;

  return (
    <main className="rr">
      {running && <AutoRefresh />}
      {running && run.pausedAt && <KeepGoing key={run.pausedAt.toISOString()} id={run.id} />}
      <header className="rr-top">
        <h1>{short(run.fromDate)} – {short(run.toDate)}</h1>
        {run.status !== "done" && <span className={`status ${run.status}`}>{run.status}</span>}
        <span className="muted small">{woke.total} wakeup{woke.total === 1 ? "" : "s"}{messages !== null && ` · ${messages} messages`}{run.usage && ` · ${formatCost(run.usage.cost)}`}</span>
        <Link className="small" href="/test">All runs</Link>
      </header>
      <details className="rr-about small muted">
        <summary>About this run</summary>
        <p>{run.model} · {run.channelIds.map((c) => RUN_SOURCES[c] ?? c).join(", ")}{run.usage && ` · ${run.usage.input.toLocaleString()} tokens in (${run.usage.cachedInput.toLocaleString()} cached), ${run.usage.output.toLocaleString()} out`}{woke.idle > 0 && ` · ${woke.idle} wakeups changed nothing`}</p>
      </details>
      {run.live && <p className="small"><Link href="/memory">Saved to the club&apos;s memory</Link>, with replies on their tasks.</p>}
      {run.error && <p className="error">{run.error}</p>}
      {running && (
        <form action={stopRun} className="rr-stop">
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

      <RunReader days={days} day={day} follow={running} wakeups={wakeups}>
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
      </RunReader>
    </main>
  );
}
