import { clubItems, type ClubItem, type Officer } from "@operations/core";
import { and, asc, between, eq, gt, isNull, ne, or, sql } from "drizzle-orm";
import Link from "next/link";
import { addDays, clock, clubToday, dayLabel, dueLabel, longDay } from "@/components/dates";
import { ItemSidebar } from "@/components/item-sidebar";
import { ROLE_LABELS } from "@/components/roles";
import { RowStatus } from "@/components/row-status";
import { Timeline } from "@/components/timeline";
import { timelineRows } from "@/components/timeline-rows";
import { recentActivity } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { captureWithContext, type SourceContext } from "@/lib/sources";

/** Yesterday, today, and the next five days. */
const DAYS_SHOWN = 7;
const TIMELINE_ENTRIES = 100;

const linkTo = (item: ClubItem, open: ClubItem | undefined) => ({
  href: item.id === open?.id ? "/" : `/?item=${item.id}`, scroll: false, id: `item-${item.id}`, "aria-current": item.id === open?.id ? ("true" as const) : undefined,
});

/** Theirs by name, or by a role they hold. The president answers for everything, so nothing is singled out. */
function isMine(task: ClubItem, officer: Officer) {
  if (officer.roles.includes("president")) return false;
  const name = officer.name.trim().toLowerCase();
  const assignee = task.assignee?.trim().toLowerCase();
  if (assignee) return assignee === name || assignee === name.split(/\s+/)[0];
  return task.role !== null && officer.roles.includes(task.role);
}

function Week({ events, next, open, today }: { events: ClubItem[]; /** The first event after these days, if they have none. */ next: ClubItem | undefined; open: ClubItem | undefined; today: string }) {
  const days = Array.from({ length: DAYS_SHOWN }, (_, n) => addDays(today, n - 1));
  return (
    <section>
      <h1>This week</h1>
      <ol className="week">
        {days.map((day) => {
          const list = events.filter((e) => e.date === day);
          return (
            <li key={day} className={`week-day${day === today ? " today" : ""}${list.length ? "" : " empty"}`}>
              <span className="week-label">{dayLabel(day, today)}</span>
              <div className="week-events">
                {list.map((e) => (
                  <Link key={e.id} {...linkTo(e, open)} className={`week-event${e.role ? ` role-${e.role}` : ""}`}>
                    <strong>{e.title}</strong>
                    {e.startTime && <span>{clock(e.startTime)}</span>}
                    <RowStatus />
                  </Link>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      {events.length === 0 && (next
        ? <p className="muted week-none">Next: <Link {...linkTo(next, open)}>{next.title}</Link>, {longDay(next.date!)}{next.startTime && `, ${clock(next.startTime)}`}</p>
        : <p className="muted week-none">Nothing on the calendar yet.</p>)}
    </section>
  );
}

function Tasks({ tasks, officer, open, today }: { tasks: ClubItem[]; officer: Officer; open: ClubItem | undefined; today: string }) {
  const rows = tasks.map((task) => ({ task, mine: isMine(task, officer) })).sort((a, b) => Number(b.mine) - Number(a.mine));
  return (
    <section>
      <h2>Tasks</h2>
      {rows.length === 0 ? <p className="muted">Nothing to do right now.</p> : (
        <ul className="tasks">
          {rows.map(({ task, mine }) => (
            <li key={task.id}>
              <Link {...linkTo(task, open)} className={`task${mine ? " mine" : ""}`}>
                <span className={`role${task.role ? ` role-${task.role}` : ""}`}>{task.role ? ROLE_LABELS[task.role] : "Anyone"}</span>
                <span className="task-title">{task.title}</span>
                {(mine || task.assignee) && <span className="task-who muted">{mine ? "Yours" : task.assignee}</span>}
                <span className={`task-due${task.date && task.date <= today ? " now" : ""}`}>{task.date ? dueLabel(task.date, today) : "No date"}</span>
                <RowStatus />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The first event after a day. */
async function nextEvent(after: string) {
  const [event] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.kind, "event"), gt(clubItems.date, after), isNull(clubItems.runId), isNull(clubItems.deletedAt)))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`).limit(1);
  return event;
}

/** An item opened from the timeline may be done, or outside the days shown. */
async function findItem(id: string | undefined) {
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return undefined;
  const [item] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.id, id), isNull(clubItems.runId), isNull(clubItems.deletedAt), ne(clubItems.kind, "memory")));
  return item;
}

/** What it came from, oldest first, each with the conversation around it. */
async function sourcesOf(item: ClubItem) {
  const found = await Promise.all(item.sourceIds.map((id) => captureWithContext(id)));
  return found.filter((s): s is SourceContext => s !== null).sort((a, b) => (a.capture.postedAt?.getTime() ?? 0) - (b.capture.postedAt?.getTime() ?? 0));
}

export default async function Home({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const officer = await requireOfficer();
  const { item: openId } = await searchParams;
  const today = clubToday();
  const lastDay = addDays(today, DAYS_SHOWN - 2);
  // The club's own items only, never a test run's. Open tasks come soonest first, with undated ones last.
  const [items, activity] = await Promise.all([getDb().select().from(clubItems)
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), or(
      and(eq(clubItems.kind, "task"), eq(clubItems.done, false)),
      and(eq(clubItems.kind, "event"), between(clubItems.date, addDays(today, -1), lastDay)),
    )))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt)), recentActivity({ limit: TIMELINE_ENTRIES })]);
  const events = items.filter((i) => i.kind === "event");
  const next = events.length ? undefined : await nextEvent(lastDay);
  const open = items.find((i) => i.id === openId) ?? (await findItem(openId));
  const sources = open ? await sourcesOf(open) : [];
  return (
    <>
      <main className="home">
        <Week events={events} next={next} open={open} today={today} />
        <div className="home-columns">
          <Tasks tasks={items.filter((i) => i.kind === "task")} officer={officer} open={open} today={today} />
          <Timeline rows={timelineRows(activity, officer.id)} seenAt={officer.timelineSeenAt?.toISOString() ?? null} />
        </div>
      </main>
      {open && <ItemSidebar item={open} sources={sources} closeHref="/" />}
    </>
  );
}
