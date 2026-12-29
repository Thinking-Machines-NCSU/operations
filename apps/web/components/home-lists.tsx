"use client";
import type { Officer } from "@operations/core";
import { addDays, clock, dayLabel, daysBetween, dueLabel, weekdayName } from "./dates";
import { ItemLink, useItems, type Item } from "./items";
import { ROLE_LABELS } from "./roles";

const DAYS_SHOWN = 7;
type Who = Pick<Officer, "name" | "roles">;

/** Theirs by name, or by a role they hold. The president answers for everything, so nothing is singled out. */
function isMine(task: Item, officer: Who) {
  if (officer.roles.includes("president")) return false;
  const name = officer.name.trim().toLowerCase();
  const assignee = task.assignee?.trim().toLowerCase();
  if (assignee) return assignee === name || assignee === name.split(/\s+/)[0];
  return task.role !== null && officer.roles.includes(task.role);
}

/** Yesterday, today, and the next five days. If they're empty, the last one shows the first event after them. */
export function Week({ today }: { today: string }) {
  const all = useItems().items.filter((i) => i.kind === "event");
  const lastDay = addDays(today, DAYS_SHOWN - 2);
  const events = all.filter((e) => e.date! <= lastDay);
  const next = events.length ? undefined : all.find((e) => e.date! > lastDay);
  const days = Array.from({ length: DAYS_SHOWN }, (_, n) => addDays(today, n - 1));
  const card = (e: Item) => (
    <ItemLink key={e.id} item={e.id} id={`item-${e.id}`} className={`week-event${e.role ? ` role-${e.role}` : ""}`}>
      <strong>{e.title}</strong>
      {e.startTime && <span>{clock(e.startTime)}</span>}
    </ItemLink>
  );
  return (
    <section>
      <h1>This week</h1>
      <ol className="week">
        {/* In an empty week, the last day gives its place to a look ahead at the next event. */}
        {(next ? days.slice(0, -1) : days).map((day) => {
          const list = events.filter((e) => e.date === day);
          return (
            <li key={day} className={`week-day${day === today ? " today" : ""}${list.length ? "" : " empty"}`}>
              <span className="week-label">{dayLabel(day, today)}</span>
              <div className="week-events">
                {list.map(card)}
              </div>
            </li>
          );
        })}
        {next && (
          <li className="week-day week-ahead">
            <svg className="week-skip" width="20" height="6" viewBox="0 0 20 6" fill="currentColor" aria-hidden="true"><circle cx="3" cy="3" r="2" /><circle cx="10" cy="3" r="2" /><circle cx="17" cy="3" r="2" /></svg>
            {/* In the list on a phone, the empty days don't show, so words say what the row of days does. */}
            <p className="week-quiet muted">No events through {weekdayName(lastDay)}.</p>
            <p className="week-wait"><strong>Next</strong><span className="muted">in {daysBetween(today, next.date!)} days</span></p>
            <span className="week-label"><span className="week-next">Next, </span>{dueLabel(next.date!, today)}</span>
            <div className="week-events">{card(next)}</div>
          </li>
        )}
      </ol>
      {events.length === 0 && !next && <p className="muted week-none">Nothing on the calendar yet.</p>}
    </section>
  );
}

export function Tasks({ officer, today }: { officer: Who; today: string }) {
  const tasks = useItems().items.filter((i) => i.kind === "task");
  const rows = tasks.map((task) => ({ task, mine: isMine(task, officer) })).sort((a, b) => Number(b.mine) - Number(a.mine));
  return (
    <section>
      <h2>Tasks</h2>
      {rows.length === 0 ? <p className="muted">Nothing to do right now.</p> : (
        <ul className="tasks">
          {rows.map(({ task, mine }) => (
            <li key={task.id}>
              <ItemLink item={task.id} id={`item-${task.id}`} className={`task${mine ? " mine" : ""}`}>
                <span className={`role${task.role ? ` role-${task.role}` : ""}`}>{task.role ? ROLE_LABELS[task.role] : "Anyone"}</span>
                <span className="task-title">{task.title}</span>
                {(mine || task.assignee) && <span className="task-who muted">{mine ? "Yours" : task.assignee}</span>}
                <span className={`task-due${task.date && task.date <= today ? " now" : ""}`}>{task.date ? dueLabel(task.date, today) : "No date"}</span>
              </ItemLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
