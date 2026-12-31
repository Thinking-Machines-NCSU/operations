"use client";
import { useState } from "react";
import type { Topic } from "@/lib/meetings/view";
import { dateParts } from "../dates";

const carried = (day: string) => { const { month, number } = dateParts(day); return `Carried over from ${month} ${number}`; };

/** What officers want to talk about. Whatever isn't ticked moves on to their next meeting. */
export function TalkList({ topics, act }: { topics: Topic[]; act: (body: object) => Promise<boolean> }) {
  /** Changed here and not saved yet. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [gone, setGone] = useState<string[]>([]);
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const tick = async (id: string, done: boolean) => {
    setTicked((t) => ({ ...t, [id]: done }));
    await act({ do: "tick-topic", topic: id, done });
    setTicked(({ [id]: _, ...rest }) => rest);
  };
  const remove = async (id: string) => {
    setGone((all) => [...all, id]);
    await act({ do: "remove-topic", topic: id });
    setGone((all) => all.filter((g) => g !== id));
  };
  const add = async () => {
    if (!adding.trim() || busy) return;
    setBusy(true);
    if (await act({ do: "add-topic", text: adding.trim() })) setAdding("");
    setBusy(false);
  };
  return (
    <section className="talk">
      <h2>To talk about</h2>
      <ul>
        {topics.filter((t) => !gone.includes(t.id)).map((t) => {
          const done = ticked[t.id] ?? t.done;
          return (
            <li key={t.id} className={done ? "done" : undefined}>
              <label>
                <input type="checkbox" checked={done} onChange={(e) => void tick(t.id, e.target.checked)} />
                <span>{t.text}<span className="muted">{[t.via ? `${t.by} with ${t.via}` : t.by, t.from && carried(t.from)].filter(Boolean).join(" · ")}</span></span>
              </label>
              <button type="button" className="icon-button" aria-label={`Remove: ${t.text}`} onClick={() => void remove(t.id)}>×</button>
            </li>
          );
        })}
      </ul>
      <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <input type="text" aria-label="Something to talk about" placeholder="Something to talk about" value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={500} />
        <button type="submit" disabled={busy || !adding.trim()}>Add</button>
      </form>
    </section>
  );
}
