import { captures, clubItems, clubReflections, driveSections, replyDrafts, testRuns, type ClubItem } from "@operations/core";
import { and, asc, desc, eq, getTableColumns, inArray, isNotNull, min, sql } from "drizzle-orm";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { ClubItemRow } from "@/components/club-item";
import { clubToday } from "@/components/dates";
import { KeepGoing } from "@/components/keep-going";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { missingRunSettings } from "@/lib/agent/llm";
import { nextWeek, weeksAround } from "@/lib/agent/next-week";
import { formatCost, wakeCounts } from "@/lib/cost";
import { getDb } from "@/lib/db";
import { channelAccess, hasProfessionalRole } from "@/lib/discord";
import { itemSources } from "@/lib/items";
import { goOn, startFirstWeek, stopWeek } from "./actions";

/** Weeks start and continue from this page, so its limit is the one that applies to them on Vercel. */
export const maxDuration = 300;

const ERRORS: Record<string, string> = {
  day: "Pick a first day that isn't in the future.",
  running: "That week can't start now: another run is still going. Wait for it, or stop it under Test runs.",
};
const day = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const span = (r: { fromDate: string; toDate: string }) => `${day(r.fromDate)} – ${day(r.toDate)}`;

/** Everything for replaying the semester, one week at a time: get ready, run a week, check it, go on. */
export default async function DeployPage({ searchParams }: { searchParams: Promise<{ error?: string; week?: string }> }) {
  await requireAdmin();
  const { error, week } = await searchParams, db = getDb(), missing = missingRunSettings();
  // Not the step logs: they run to megabytes each.
  const { id, fromDate, toDate, status, afterId } = testRuns;
  const all = await db.select({ id, fromDate, toDate, status, afterId }).from(testRuns).where(eq(testRuns.deploy, true)).orderBy(desc(testRuns.createdAt));
  const latest = all[0], shown = all.find((r) => r.id === week) ?? latest;
  const chain: typeof all = [];
  for (let r = latest; r; r = all.find((x) => x.id === r!.afterId)) chain.unshift(r);
  const others = all.filter((r) => !chain.includes(r));

  return (
    <main className="wide">
      <header className="top">
        <h1>Deploy</h1>
        <Link href="/test">Test runs</Link>
      </header>
      <p className="muted">Replay the semester one week at a time. It all happens in a sandbox: nothing goes on Google Calendar, no email is sent, and the club&apos;s real tasks and memory don&apos;t change.</p>
      {missing.length > 0 && <p className="error" role="alert">Weeks can&apos;t start here yet. This server is missing: {missing.join(", ")}.</p>}
      {error && error !== "setup" && <p className="error" role="alert">{ERRORS[error] ?? "Something was off. Try again."}</p>}

      {chain.length > 0 && (
        <nav className="days" aria-label="Weeks">
          {chain.map((r, i) => <Link key={r.id} href={`/deploy?week=${r.id}`} aria-current={r.id === shown!.id ? "page" : undefined}>{i + 1}. {span(r)}{r.status === "running" ? " · running" : r.status === "failed" ? " · failed" : ""}</Link>)}
        </nav>
      )}
      {shown ? <Week id={shown.id} /> : <Ready />}
      {shown && (
        <details className="group">
          <summary className="muted">{others.length > 0 ? `Other tries (${others.length}), sources and starting over` : "Sources and starting over"}</summary>
          {others.length > 0 && <ul>{others.map((r) => <li key={r.id}><Link href={`/deploy?week=${r.id}`}>{span(r)}</Link> <span className={`status ${r.status}`}>{r.status}</span></li>)}</ul>}
          <Ready again />
        </details>
      )}
    </main>
  );
}

/** What's been brought in, and the button for the first week. */
async function Ready({ again = false }: { again?: boolean }) {
  const db = getDb();
  const [counts, [versions], channels, professional] = await Promise.all([
    db.select({ source: captures.source, n: sql<number>`count(*)::int`, first: min(captures.postedAt) }).from(captures).where(inArray(captures.source, ["google_drive", "gmail", "linear", "github"])).groupBy(captures.source),
    db.select({ n: sql<number>`count(distinct (${driveSections.fileId}, ${driveSections.since}))::int`, docs: sql<number>`count(distinct ${driveSections.fileId})::int` }).from(driveSections).where(isNotNull(driveSections.until)),
    channelAccess(),
    hasProfessionalRole(),
  ]);
  const of = (source: string) => counts.find((c) => c.source === source), since = (source: string) => { const c = of(source); return c?.first ? `${c.n.toLocaleString()} since ${day(c.first.toLocaleDateString("en-CA", { timeZone: "America/New_York" }))}` : "none yet"; };
  // The latest semester to have started: over winter break, that's still the fall.
  const today = clubToday(), year = Number(today.slice(0, 4));
  const semester = [`${year}-08-17`, `${year}-01-11`, `${year - 1}-08-17`].find((d) => d <= today)!;
  const seen = channels.filter((c) => c.sees instanceof Date), unseen = channels.filter((c) => !seen.includes(c));
  const rows: [string, string, string][] = [
    ["Old versions of docs", versions?.n ? `${versions.n} of ${versions.docs} docs` : "none yet", "Run importHistory in Apps Script until its log says Done."],
    ["Drive changes and comments", since("google_drive"), "Comes in with the same import."],
    ["Email", since("gmail"), "Comes in by itself."],
    ["Linear", since("linear"), "Upload the file under Test runs, Bring in Linear."],
    ["GitHub", since("github"), "Background only. The agent doesn't act on it."],
    ["Discord", seen.length ? seen.map((c) => c.name).join(", ") : "no channels", unseen.length ? `Can't see messages in ${unseen.map((c) => c.name).join(", ")}. Give the bot View Channel and Read Message History there.` : "The bot can read them all."],
    ["Names in #general and #opportunities", professional ? "officers and professionals only" : "no Professional role found", professional ? "Everyone else shows as \"A member\"." : "Weeks won't run until the server has a role called Professional."],
  ];
  return (
    <>
      <section className="group">
        <h2>{again ? "What's been brought in" : "1. Check that everything is in"}</h2>
        <dl className="ready">{rows.map(([name, have, how]) => <div key={name}><dt>{name}</dt><dd>{have}<span className="muted small"> · {how}</span></dd></div>)}</dl>
      </section>
      <section className="group">
        <h2>{again ? "Start over" : "2. Start the first week"}</h2>
        <form action={startFirstWeek} className="card run-form">
          <label>First day <input type="date" name="from" defaultValue={semester} max={today} required /></label>
          <SubmitButton className={again ? undefined : "primary"} pendingText="Starting…">{again ? "Start over from here" : "Run the first week"}</SubmitButton>
          <span className="muted small">Runs through that Sunday, and stops if it costs $0.50.{again && " The weeks you have are kept."}</span>
        </form>
      </section>
    </>
  );
}

/** One week: how it's going, what to do next, and everything it did. */
async function Week({ id }: { id: string }) {
  const db = getDb();
  const { steps: _, ...fields } = getTableColumns(testRuns);
  const [[run], weeks, items, learned, drafts] = await Promise.all([
    db.select(fields).from(testRuns).where(eq(testRuns.id, id)),
    weeksAround(id),
    db.select().from(clubItems).where(eq(clubItems.runId, id)).orderBy(asc(clubItems.date), asc(clubItems.createdAt)),
    db.select().from(clubReflections).where(eq(clubReflections.runId, id)).orderBy(asc(clubReflections.day), asc(clubReflections.createdAt)),
    db.select().from(replyDrafts).where(and(eq(replyDrafts.runId, id), eq(replyDrafts.status, "draft"))).orderBy(asc(replyDrafts.createdAt)),
  ]);
  if (!run) return null;
  // The step log runs to megabytes, so it's only read once the week is over.
  const [log] = run.status === "running" ? [] : await db.select({ steps: testRuns.steps }).from(testRuns).where(eq(testRuns.id, id));
  const woke = log && wakeCounts(log.steps);
  const sourcesOf = await itemSources(items), before = weeks.before.at(-1), next = nextWeek(run);
  const total = Object.keys(run.messageCount ?? {}).length, messages = Object.values(run.messageCount ?? {}).reduce((a, b) => a + b, 0);

  // Everything carried over was copied when the week began, so anything touched since is this week's.
  const since = (d: Date | null) => d !== null && d > run.createdAt;
  const isNew = (i: ClubItem) => (i.createdInBatch ?? "") >= run.fromDate;
  const live = items.filter((i) => !i.deletedAt), fresh = live.filter(isNew);
  const finished = live.filter((i) => i.done && since(i.doneAt)), changed = live.filter((i) => !isNew(i) && !finished.includes(i) && since(i.updatedAt));
  const removed = items.filter((i) => i.deletedAt && since(i.deletedAt));
  const carried = live.filter((i) => !fresh.includes(i) && !finished.includes(i) && !changed.includes(i));
  const lists: [string, ClubItem[]][] = [
    ["New tasks", fresh.filter((i) => i.kind === "task" && !finished.includes(i))],
    ["Would be on Google Calendar", fresh.filter((i) => i.kind === "event" && i.calendar)],
    ["New events, only in the app", fresh.filter((i) => i.kind === "event" && !i.calendar)],
    ["New standing rules", fresh.filter((i) => i.standing)],
    ["New memories", fresh.filter((i) => i.kind === "memory" && !i.standing)],
    ["Finished", finished],
    ["Changed", changed],
    ["Deleted", removed],
  ];
  const entry = learned.filter((r) => r.day >= run.fromDate), lessons = learned.at(-1)?.lessons ?? [];
  const known = new Set(learned.filter((r) => r.day < run.fromDate).at(-1)?.lessons ?? []);

  return (
    <>
      {run.status === "running" && <AutoRefresh />}
      {run.status === "running" && run.pausedAt && <KeepGoing key={run.pausedAt.toISOString()} id={run.id} />}
      <section className="card weeks">
        <h2>Week {weeks.before.length + 1}: {span(run)} <span className={`status ${run.status}`}>{run.status}</span></h2>
        <p className="small muted">
          {run.status === "running"
            ? `${total ? `${Math.min(run.batchesDone, total)} of ${total} groups of messages handled` : "Bringing in messages"}. Keep this page open: a long week continues from here.`
            : `${messages} messages · this week ${formatCost(run.usage?.cost)} · all ${weeks.before.length + 1} so far ${formatCost(weeks.cost)}`}
        </p>
        {woke && woke.total > 0 && <p className="small muted">{woke.total} wakeups: {woke.messages} for messages, {woke.total - woke.messages} to review its own work.{woke.idle > 0 && ` ${woke.idle} of the ${woke.messages} for messages changed nothing and cost ${formatCost(woke.idleCost)}.`}</p>}
        {run.error && <p className="error">{run.error}</p>}
        {run.status === "running" && <form action={stopWeek}><input type="hidden" name="id" value={run.id} /><SubmitButton pendingText="Stopping…">Stop</SubmitButton></form>}
        {run.status === "done" && <p>Check what it did below. If it looks right, go on. If not, tell Claude what was wrong, then do this week again once it&apos;s fixed.</p>}
        {next && <form action={goOn}><input type="hidden" name="id" value={run.id} /><SubmitButton className={weeks.after.length ? undefined : "primary"} pendingText="Starting…">{weeks.after.length ? `Do ${span({ fromDate: next.from, toDate: next.to })} again from here` : `Go on to ${span({ fromDate: next.from, toDate: next.to })}`}</SubmitButton></form>}
        {before && run.status !== "running" && <form action={goOn}><input type="hidden" name="id" value={before.id} /><SubmitButton pendingText="Starting…">Do this week again</SubmitButton></form>}
        {!before && run.status !== "running" && <form action={startFirstWeek}><input type="hidden" name="from" value={run.fromDate} /><SubmitButton pendingText="Starting…">Do this week again</SubmitButton></form>}
        <span className="small"><Link href={`/test/${run.id}/day`}>Play it back day by day</Link> · <Link href={`/test/${run.id}`}>Full log</Link></span>
      </section>

      <div className="cols">
        <section>
          {lists.filter(([, list]) => list.length > 0).map(([title, list]) => <Items key={title} title={title} list={list} sourcesOf={sourcesOf} />)}
          {lists.every(([, list]) => !list.length) && <p className="muted">{run.status === "running" ? "Nothing yet." : "It didn't change anything this week."}</p>}
          {carried.length > 0 && (
            <details className="group">
              <summary className="muted">Everything else it had already <span className="small">{carried.length}</span></summary>
              <ul className="items">{carried.map((i) => <ClubItemRow key={i.id} item={i} sources={sourcesOf(i)} />)}</ul>
            </details>
          )}
        </section>
        <section>
          <div className="group">
            <h2>What it learned</h2>
            {entry.map((r) => <div key={r.id} className="card"><div className="notes small">{r.text || "Nothing to say about this week."}</div></div>)}
            {!entry.length && <p className="muted small">It looks back once the week is over.</p>}
            {lessons.length > 0 && <><h3>Lessons it works by now</h3><ul className="lessons">{lessons.map((l) => <li key={l}>{l}{weeks.before.length > 0 && !known.has(l) && <span className="status running">new</span>}</li>)}</ul></>}
          </div>
          {drafts.length > 0 && (
            <div className="group">
              <h2>Emails it would have drafted <span className="muted small">{drafts.length}</span></h2>
              {drafts.map((r) => <details key={r.id} className="card reply"><summary>{r.subject} <span className="muted small">· to {r.to.join(", ")}</span></summary><div className="msg final">{r.text}</div></details>)}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function Items({ title, list, sourcesOf }: { title: string; list: ClubItem[]; sourcesOf: Awaited<ReturnType<typeof itemSources>> }) {
  return (
    <div className="group">
      <h2>{title} <span className="muted small">{list.length}</span></h2>
      <ul className="items">{list.map((i) => <ClubItemRow key={i.id} item={i} sources={sourcesOf(i)} />)}</ul>
    </div>
  );
}
