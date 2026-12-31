"use client";
import { useState } from "react";
import { dueWords } from "../dates";
import { useItemDetails } from "../item-details";
import { SourceList } from "../item-sources";
import { useItems } from "../items";
import type { SaveState } from "../meeting/data";
import { Over } from "../over";
import { RoleIcon } from "../role-icon";
import { ROLE_LABELS } from "../roles";
import { Bar } from "../skeleton";
import { Draft } from "./draft";

/** A task that has something to send: opens wide, with what's written looking the way it will go out. */
export function DraftPanel({ id, today }: { id: string; today: string }) {
  const { items, close, markDone, remove } = useItems();
  const { details, failed, reload } = useItemDetails(id);
  const [state, setState] = useState<SaveState | null>(null);
  const item = items.find((i) => i.id === id) ?? details?.item;
  const sources = details?.sources;
  return (
    <Over label={item ? `Task: ${item.title}` : "Task"} from={`item-${id}`} onClose={close}
      status={state && <span className={state.is === "stuck" ? "error" : "muted"} role="status">{state.is === "saved" ? "Saved" : state.is === "saving" ? "Saving…" : "Not saved"}</span>}>
      <div className="mp-in">
        {item ? <h1 className="draft-title">{item.title}</h1> : <Bar width="55%" height={34} />}
        {item && (
          <div className="facts">
            {item.role && <span className={`role role-${item.role}`}><RoleIcon role={item.role} size={16} />{ROLE_LABELS[item.role]}</span>}
            {[item.done && "Done", item.date && dueWords(item.date, today), item.assignee].filter(Boolean).map((f) => <span key={String(f)} className="muted">{f}</span>)}
          </div>
        )}
        <Draft id={id} onState={setState} onFinished={reload} />
        {item?.notes && <section className="draft-more"><h2>Notes</h2><p className="item-notes">{item.notes}</p></section>}
        <section className="draft-more">
          <h2>{sources && sources.length > 1 ? `Sources (${sources.length})` : "Sources"}</h2>
          {sources ? sources.length ? <SourceList sources={sources} /> : <p className="muted">No source was saved for this.</p>
            : failed ? <p className="muted">This didn&apos;t load. <button type="button" onClick={() => void reload()}>Try again</button></p> : <Bar width="60%" />}
        </section>
        {item && (
          <div className="draft-actions draft-more">
            <button type="button" onClick={() => markDone(item, !item.done)}>{item.done ? "Not done yet" : "Mark done"}</button>
            <button type="button" onClick={() => remove(item)}>Delete task</button>
          </div>
        )}
      </div>
    </Over>
  );
}
