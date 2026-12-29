"use client";
import type { Officer } from "@operations/core";
import { dueLabel } from "./dates";
import { ItemLink, useItems, type Item } from "./items";
import { ROLE_LABELS } from "./roles";

type Who = Pick<Officer, "name" | "roles">;

/** Theirs by name, or by a role they hold. The president answers for everything, so nothing is singled out. */
function isMine(task: Item, officer: Who) {
  if (officer.roles.includes("president")) return false;
  const name = officer.name.trim().toLowerCase();
  const assignee = task.assignee?.trim().toLowerCase();
  if (assignee) return assignee === name || assignee === name.split(/\s+/)[0];
  return task.role !== null && officer.roles.includes(task.role);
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
