"use client";
import { useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { setDone } from "@/app/memory/actions";
import type { MeetingView } from "@/lib/meetings/view";
import { activityTime, dateParts, dueLabel, timeRange } from "../dates";
import { useItemDetails } from "../item-details";
import { SourceList } from "../item-sources";
import { ItemLink, useItems } from "../items";
import { isOver } from "../draft/data";
import { Draft } from "../draft/draft";
import { Over } from "../over";
import { ROLE_LABELS } from "../roles";
import { Sharing } from "../sharing";
import { Bar } from "../skeleton";
import { useToast } from "../toast";
import { ask, MeetingFailed, useAutosave, useMeeting, type SaveState } from "./data";
import type { EditorHandle } from "./editor";
import { TalkList } from "./talk-list";
import { Transcript } from "./transcript";

const Editor = lazy(() => import("./editor"));

const shortDate = (day: string) => { const { weekday, month, number } = dateParts(day); return `${weekday}, ${month} ${number}`; };
const Lines = () => <div className="bones" aria-busy="true"><span className="sr-only" role="status">Loading</span><Bar width="35%" height={22} /><Bar width="100%" /><Bar width="92%" /><Bar width="60%" /></div>;

/** A line of text that's edited in place. Saved on Enter or when it's left; Escape puts it back. */
function Field({ label, value, placeholder, className, onSave }: { label: string; value: string; placeholder: string; className?: string; /** False if it was refused. */ onSave: (value: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  const [last, setLast] = useState(value);
  if (last !== value) { setLast(value); setText(value); }
  const ref = useRef<HTMLTextAreaElement>(null);
  const cancelled = useRef(false);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") { e.preventDefault(); ref.current?.blur(); }
    if (e.key === "Escape" && text !== value) { e.preventDefault(); cancelled.current = true; setText(value); ref.current?.blur(); }
  };
  const leave = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    if (text.trim() !== value.trim()) void onSave(text.trim()).then((ok) => { if (!ok) setText(value); });
  };
  return <textarea ref={ref} rows={1} className={className} aria-label={label} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value.replace(/\n/g, " "))} onKeyDown={onKey} onBlur={leave} />;
}

type Changes = { title?: string; topic?: string | null; lead?: string | null; location?: string | null; date?: string; startTime?: string | null; endTime?: string | null };

function When({ event, onSave }: { event: MeetingView["event"]; onSave: (set: Changes) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const submit = async (form: FormData) => {
    setSaving(true);
    const get = (name: string) => String(form.get(name) ?? "") || null;
    if (await onSave({ date: get("date") ?? undefined, startTime: get("start"), endTime: get("end") })) setOpen(false);
    setSaving(false);
  };
  if (!open) {
    return <button type="button" className="mp-value" onClick={() => setOpen(true)}>{event.date ? shortDate(event.date) : "No date"}{event.startTime ? `, ${timeRange(event.startTime, event.endTime)}` : <span className="muted">, add a time</span>}</button>;
  }
  return (
    <form className="mp-when" onSubmit={(e) => { e.preventDefault(); void submit(new FormData(e.currentTarget)); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } }}>
      <input autoFocus type="date" name="date" aria-label="Date" required defaultValue={event.date ?? ""} />
      <input type="time" name="start" aria-label="Starts" defaultValue={event.startTime ?? ""} />
      <span>to</span>
      <input type="time" name="end" aria-label="Ends" defaultValue={event.endTime ?? ""} />
      <button type="submit" className="primary" disabled={saving}>Save</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      {event.calendar && <p className="muted small">Google Calendar changes too.</p>}
    </form>
  );
}

function Tasks({ view, today, act, reload }: { view: MeetingView; today: string; act: (body: object) => Promise<boolean>; reload: () => Promise<unknown> }) {
  const toast = useToast();
  /** Ticked here and not saved yet. */
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  const tick = async (id: string, done: boolean) => {
    setTicked((t) => ({ ...t, [id]: done }));
    const form = new FormData();
    form.set("id", id);
    form.set("done", String(done));
    try { await setDone(form); await reload(); } catch { toast({ text: "That didn't work. Try again." }); }
    setTicked(({ [id]: _, ...rest }) => rest);
  };
  const run = async (body: object) => { setBusy(true); const ok = await act(body); setBusy(false); return ok; };
  return (
    <section className="mp-tasks">
      <h2>{view.kind === "officers" ? "Next steps" : "Tasks"}</h2>
      <ul>
        {view.tasks.map((t) => {
          const done = ticked[t.id] ?? t.done, late = !done && t.date !== null && t.date < today;
          return (
            <li key={t.id} className={done ? "done" : undefined}>
              <input type="checkbox" checked={done} aria-label={`${t.title}: done`} onChange={(e) => void tick(t.id, e.target.checked)} />
              <ItemLink item={t.id}>{t.title}</ItemLink>
              <span className="muted">{[t.assignee ?? (t.role && ROLE_LABELS[t.role]), !done && !late && t.date && dueLabel(t.date, today)].filter(Boolean).join(" · ")}{late && <> <span className="late">{dueLabel(t.date!, today)}</span></>}</span>
            </li>
          );
        })}
      </ul>
      <form onSubmit={async (e) => { e.preventDefault(); if (adding.trim() && await run({ do: "add-task", title: adding.trim() })) setAdding(""); }}>
        <input type="text" aria-label="New task" placeholder="Add a task" value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={300} />
        {adding.trim() && <button type="submit" disabled={busy}>Add</button>}
        {view.kind === "members" && !view.tasks.length && !adding.trim() && <button type="button" disabled={busy} onClick={() => void run({ do: "add-usual-tasks" })}>Add the usual tasks</button>}
      </form>
    </section>
  );
}

/** Loads only once it's opened. */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [seen, setSeen] = useState(false);
  return <details className="mp-fold" onToggle={(e) => { if (e.currentTarget.open) setSeen(true); }}><summary>{title}</summary>{seen && children}</details>;
}

function Behind({ id, view, onSaved }: { id: string; view: MeetingView; onSaved: () => Promise<unknown> }) {
  const { details, failed, reload } = useItemDetails(id);
  if (!details) return failed ? <p className="muted">This didn&apos;t load.</p> : <Lines />;
  return (
    <div className="mp-behind">
      <Sharing id={id} calendar={details.item.calendar} status={details.sharing} onSaved={async () => { await reload(); await onSaved(); }} />
      <section>
        <h3>Sources</h3>
        {view.docUrl && <p><a href={view.docUrl} target="_blank" rel="noreferrer">The club doc it was brought in from</a></p>}
        {details.sources.length ? <SourceList sources={details.sources} /> : !view.docUrl && <p className="muted">No source was saved for this.</p>}
      </section>
    </div>
  );
}

const saying = (state: SaveState) => (state.is === "saved" ? "Saved" : state.is === "saving" ? "Saving…" : "Not saved");

/** What's written for this meeting and not sent yet, as it will look. */
function Drafts({ view, today, reload }: { view: MeetingView; today: string; reload: () => Promise<unknown> }) {
  const { drafts } = useItems();
  const ready = view.tasks.filter((t) => { const mark = drafts[t.id]; return mark && !isOver(mark.status); });
  if (!ready.length) return null;
  return (
    <section className="mp-drafts">
      <h2>Drafts</h2>
      {ready.map((t) => (
        <section key={t.id}>
          <h3><ItemLink item={t.id}>{t.title}</ItemLink>{t.date && !t.done && <span className="muted">{dueLabel(t.date, today)}</span>}</h3>
          <Draft id={t.id} onFinished={reload} />
        </section>
      ))}
    </section>
  );
}

/** A meeting's page. Slides in over the rest of the app, or sits beside the list of meetings. What the app already knows shows at once. */
export function MeetingPanel({ id, today, beside = false }: { id: string; today: string; beside?: boolean }) {
  const { items, close, remove, mayLeave, moveTo } = useItems();
  const router = useRouter();
  const toast = useToast();
  const { view, setView, failure, reload } = useMeeting(id);
  const editor = useRef<EditorHandle>(null);
  const [conflict, setConflict] = useState<{ body: string; version: string } | null>(null);
  const { state, saver } = useAutosave(id, setConflict);
  /** What the editor starts with. */
  const [first, setFirst] = useState<string | null>(null);
  const touched = useRef(false);
  const event = view?.event ?? items.find((i) => i.id === id);

  /** Shows this version of the page and goes on from it. */
  const adopt = useCallback((now: { body: string; version: string }) => {
    saver.start(now);
    setFirst(now.body);
    editor.current?.show(now.body);
  }, [saver]);
  // Only the first one to arrive. After that the editor has the page, and it changes when someone else's did.
  if (view && first === null) { setFirst(view.body); saver.start(view); }

  useEffect(() => {
    const ask = () => !(saver.dirty() && state.is === "stuck") || window.confirm(`Your last changes to this page aren't saved. ${state.why.error} Leave it anyway?`);
    mayLeave.current = ask;
    return () => { if (mayLeave.current === ask) mayLeave.current = null; };
  }, [mayLeave, saver, state]);
  // Its name, agenda and tasks also show on the page behind.
  useEffect(() => () => { if (touched.current) setTimeout(() => router.refresh(), 400); }, [router]);

  /** Shows the page as it is now, unless there's something here that isn't saved. */
  const catchUp = useCallback(async () => {
    const now = await reload();
    if (now && !saver.dirty() && now.version !== saver.version()) adopt(now);
  }, [adopt, reload, saver]);
  useEffect(() => {
    const onBack = () => { if (document.visibilityState === "visible" && !saver.dirty()) void catchUp(); };
    document.addEventListener("visibilitychange", onBack);
    return () => document.removeEventListener("visibilitychange", onBack);
  }, [catchUp, saver]);
  // The list of what's missing is worked out from the page.
  const noAgenda = view?.notReady.some((n) => /agenda/i.test(n));
  useEffect(() => { if (state.is === "saved" && touched.current && noAgenda) void reload(); }, [state.is, noAgenda, reload]);

  const send = async (method: "PATCH" | "POST", body: object) => {
    touched.current = true;
    try {
      const now = await ask(id, method, body);
      setView(now);
      // The list beside it shows its name and day.
      if (beside) router.refresh();
      return now;
    } catch (e) {
      toast({ text: e instanceof MeetingFailed ? e.failure.error : "That didn't work. Try again." });
      return null;
    }
  };
  const save = async (set: Changes) => Boolean(await send("PATCH", set));
  const act = async (body: object) => Boolean(await send("POST", body));
  const goBack = async (edit: string) => {
    await saver.now();
    if (saver.dirty()) return toast({ text: "Your last changes aren't saved yet, so nothing was put back." });
    const now = await send("POST", { do: "put-back", edit });
    if (!now) return;
    if (now.version !== saver.version()) adopt(now);
    toast({ text: "Put back. This is in the list of changes too." });
  };

  const status = <span className={state.is === "stuck" ? "error" : "muted"} role="status">{view && saying(state)}</span>;
  const label = event ? `Meeting page: ${event.title}` : "Meeting page";
  const page = (
    <>
      {state.is === "stuck" && !conflict && <p className="mp-notice error" role="alert">{state.why.error}{state.why.code === "failed" && " Trying again in a moment."}</p>}
      {conflict && (
        <div className="mp-notice" role="alert">
          <p>Someone else changed this page while you were writing. Which one should stay?</p>
          <button type="button" className="primary" onClick={() => { const c = conflict; setConflict(null); void saver.over(c); }}>Keep mine</button>
          <button type="button" onClick={() => { const c = conflict; setConflict(null); adopt(c); }}>Use theirs</button>
          <p className="muted small">If you keep yours, theirs is still under “Earlier versions”.</p>
        </div>
      )}
      <div className="mp-in">
        {!event ? (failure ? null : <Bar width="55%" height={34} />) : view ? <Field label="Name" className="mp-title" value={event.title} placeholder="Name" onSave={async (title) => title !== "" && save({ title })} /> : <p className="mp-title">{event.title}</p>}
        {failure && !view && <p className="muted">{failure.error} {failure.code !== "gone" && <button type="button" onClick={() => void reload()}>Try again</button>}</p>}
        {!view && !failure && <Lines />}
        {view && (
          <>
            <dl className="mp-facts">
              {view.kind === "members" && <><dt>Topic</dt><dd><Field label="Topic" value={view.topic ?? ""} placeholder="Add a topic" onSave={(v) => save({ topic: v || null })} /></dd>
              <dt>Lead</dt><dd><Field label="Lead" value={view.lead ?? ""} placeholder="Who runs it?" onSave={(v) => save({ lead: v || null })} /></dd></>}
              <dt>When</dt><dd><When event={view.event} onSave={save} /></dd>
              <dt>Where</dt><dd><Field label="Where" value={view.event.location ?? ""} placeholder="Add a room" onSave={(v) => save({ location: v || null })} /></dd>
              {view.notReady.length > 0 && <><dt>Still needed</dt><dd className="mp-needed">{view.notReady.join(" · ")}</dd></>}
            </dl>
            {view.kind === "officers" && <TalkList topics={view.topics} act={act} />}
            <Suspense fallback={<Lines />}>
              <Editor ref={editor} body={first ?? view.body} onEscape={beside ? () => (document.activeElement as HTMLElement | null)?.blur() : close} onChange={(body) => { touched.current = true; saver.change(body); }} />
            </Suspense>
            <Drafts view={view} today={today} reload={async () => { touched.current = true; await reload(); }} />
            <Tasks view={view} today={today} act={act} reload={async () => { touched.current = true; await reload(); }} />
            <Transcript id={id} recordings={view.recordings} act={act} />
            <Fold title="Earlier versions">
              {view.history.length ? (
                <ul className="mp-history">
                  {view.history.map((h) => (
                    <li key={h.id}><span>{h.who}{h.via && ` with ${h.via}`} changed {h.part === "body" ? "the page" : "the topic or lead"}<span className="muted">{activityTime(new Date(h.at))}</span></span><button type="button" onClick={() => void goBack(h.id)}>Go back to before this</button></li>
                  ))}
                </ul>
              ) : <p className="muted">Nothing has changed since it was started.</p>}
            </Fold>
            <Fold title="Calendar and source"><Behind id={id} view={view} onSaved={async () => { touched.current = true; await reload(); }} /></Fold>
            <button type="button" className="mp-delete" onClick={() => remove(view.event)}>Delete this meeting</button>
          </>
        )}
      </div>
    </>
  );
  return beside ? (
    <article className="mp mp-beside" aria-label={label}>
      <div className="mp-top"><button type="button" className="mp-back" onClick={() => moveTo("/meetings")}>← Meetings</button>{status}</div>
      {page}
    </article>
  ) : <Over label={label} from={`item-${id}`} status={status} onClose={close}>{page}</Over>;
}
