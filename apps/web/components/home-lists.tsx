"use client";
import type { Officer } from "@operations/core";
import type { ReactNode } from "react";
import { addDays, dayParts, dueLabel } from "./dates";
import { HasDraft, saysDraft } from "./draft/mark";
import { ItemLink, useItems, type Item } from "./items";
import { RoleIcon } from "./role-icon";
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

type Row = { task: Item; mine: boolean };
const roleName = (role: Item["role"]) => (role ? ROLE_LABELS[role] : "Anyone");

function Due({ date, today }: { date: string | null; today: string }) {
  const { above, number, below } = date ? dayParts(date, today) : { above: "", number: "–", below: "" };
  return (
    <span className={`task-day${date && date <= today ? " now" : ""}`}>
      <span className="sr-only">{date ? dueLabel(date, today) : "No date"}</span>
      <span aria-hidden="true">{above}<strong>{number}</strong>{below}</span>
    </span>
  );
}

function TaskRows({ rows, today, about }: { rows: Row[]; today: string; /** What to say under a task's title. */ about: (row: Row) => ReactNode }) {
  const { drafts } = useItems();
  return (
    <ul>
      {rows.map((row) => {
        const under = about(row), draft = saysDraft(drafts[row.task.id]);
        return (
          <li key={row.task.id}>
            <ItemLink item={row.task.id} id={`item-${row.task.id}`} className={`task${row.mine ? " mine" : ""}`}>
              <Due date={row.task.date} today={today} />
              <span><span className="task-title">{row.task.title}</span>{(under || draft) && <span className="task-about">{under}{under && draft && " · "}{draft && <HasDraft mark={drafts[row.task.id]!} />}</span>}</span>
              {/* The date says it to screen readers. */}
              {row.task.date && row.task.date < today && <span className="late" aria-hidden="true">Late</span>}
            </ItemLink>
          </li>
        );
      })}
    </ul>
  );
}

/** One panel for each role, in two columns. The next panel goes in the shorter one. */
function ByRole({ rows, today }: { rows: Row[]; today: string }) {
  const roles = [...new Set(rows.map((r) => r.task.role))];
  const left = { size: 0, panels: [] as ReactNode[] }, right = { size: 0, panels: [] as ReactNode[] };
  roles.forEach((role, order) => {
    const own = rows.filter((r) => r.task.role === role);
    const allMine = own.every((r) => r.mine);
    const column = right.size < left.size ? right : left;
    column.size += own.length + 1;
    column.panels.push(
      // Narrow screens drop the columns, so the panels need their order.
      <section key={role} className={`task-panel${allMine ? " mine" : ""}`} style={{ order }}>
        <h4 className="task-role"><RoleIcon role={role} />{roleName(role)}{allMine && <span className="muted">Yours</span>}</h4>
        <TaskRows rows={own} today={today} about={({ task, mine }) => (allMine ? null : mine ? "Yours" : task.assignee)} />
      </section>,
    );
  });
  return <div className="task-roles"><div>{left.panels}</div><div>{right.panels}</div></div>;
}

/** What's late or due by tomorrow comes first, whoever it's for. The rest is grouped by role. */
export function Tasks({ officer, today }: { officer: Who; today: string }) {
  const tasks = useItems().items.filter((i) => i.kind === "task");
  const rows = tasks.map((task) => ({ task, mine: isMine(task, officer) })).sort((a, b) => Number(b.mine) - Number(a.mine));
  const tomorrow = addDays(today, 1);
  const isSoon = ({ task }: Row) => task.date !== null && task.date <= tomorrow;
  const soon = rows.filter(isSoon), later = rows.filter((r) => !isSoon(r));
  return (
    <section>
      <h2>Tasks</h2>
      {rows.length === 0 ? <p className="muted">Nothing to do right now.</p> : (
        <div className="tasks">
          {soon.length > 0 && (
            <>
              <h3 className="now">Due soon</h3>
              <div className="task-panel">
                <TaskRows rows={soon} today={today} about={({ task, mine }) => {
                  const who = mine ? "Yours" : task.assignee;
                  return <>{roleName(task.role)}{who && ` · ${who}`}</>;
                }} />
              </div>
            </>
          )}
          {later.length > 0 && <>{soon.length > 0 && <h3>Later, by role</h3>}<ByRole rows={later} today={today} /></>}
        </div>
      )}
    </section>
  );
}
