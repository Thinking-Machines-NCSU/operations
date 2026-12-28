import { clubItems, type ClubItem, type Officer } from "@operations/core";
import { and, asc, between, eq, isNull, or, sql } from "drizzle-orm";
import Link from "next/link";
import { addDays, clock, clubToday, dayLabel, dueLabel } from "@/components/dates";
import { ItemSidebar } from "@/components/item-sidebar";
import { ROLE_LABELS } from "@/components/roles";
import { RowStatus } from "@/components/row-status";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";

/** Yesterday, today, and the next five days. */
const DAYS_SHOWN = 7;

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

function Week({ events, open, today }: { events: ClubItem[]; open: ClubItem | undefined; today: string }) {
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
      {events.length === 0 && <p className="muted week-none">Nothing on the calendar these days.</p>}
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

export default async function Home({ searchParams }: { searchParams: Promise<{ item?: string }> }) {
  const officer = await requireOfficer();
  const { item: openId } = await searchParams;
  const today = clubToday();
  // The club's own items only, never a test run's. Open tasks come soonest first, with undated ones last.
  const items = await getDb().select().from(clubItems)
    .where(and(isNull(clubItems.runId), isNull(clubItems.deletedAt), or(
      and(eq(clubItems.kind, "task"), eq(clubItems.done, false)),
      and(eq(clubItems.kind, "event"), between(clubItems.date, addDays(today, -1), addDays(today, DAYS_SHOWN - 2))),
    )))
    .orderBy(asc(clubItems.date), sql`${clubItems.startTime} asc nulls first`, asc(clubItems.createdAt));
  const open = items.find((i) => i.id === openId);
  const sourcesOf = await itemSources(open ? [open] : []);
  return (
    <>
      <main className="home">
        <Week events={items.filter((i) => i.kind === "event")} open={open} today={today} />
        <Tasks tasks={items.filter((i) => i.kind === "task")} officer={officer} open={open} today={today} />
      </main>
      {open && <ItemSidebar item={open} sources={sourcesOf(open)} closeHref="/" />}
    </>
  );
}
