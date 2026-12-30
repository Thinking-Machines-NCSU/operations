"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent as KeyPress } from "react";
import { flushSync } from "react-dom";
import { putBack } from "@/app/chat-actions";
import { deleteItem, restoreItem } from "@/app/memory/actions";
import { MAX_MESSAGE, MAX_TURNS, type ChatChange, type ChatEvent, type ChatSource, type ChatTurn } from "@/lib/agent/chat-types";
import { BASE_PATH } from "@/lib/paths";
import { RoleIcon } from "./role-icon";
import { ROLE_LABELS } from "./roles";

type Change = ChatChange & { undone?: boolean };
type Turn = { id: string; you: string; file?: { name: string; text: string }; step: string | null; changes: Change[]; answer: string; sources: ChatSource[]; error?: string };

const MAX_FILE_BYTES = 4_000_000;
const TWICE_MS = 400;
const ASKS = ["What’s left before the next meeting?", "What changed in Drive this week?"];
const KIND = { task: "Task", event: "Event", memory: "Memory" };

const Icon = ({ d, size = 20 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const TALK = "M21 12a8 8 0 0 1-8 8H4l2-3.2A8 8 0 1 1 21 12z", CLOSE = "M6 6l12 12M18 6L6 18", UP = "M12 19V5M6 11l6-6 6 6";
const CLIP = "M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8";

/** Somewhere a space or a slash means itself. */
const isTyping = (t: EventTarget | null) => t instanceof Element && Boolean(t.closest("input, textarea, select, button, summary, [contenteditable]"));
const hasFiles = (e: DragEvent) => Boolean(e.dataTransfer?.types.includes("Files"));

/** The first space also scrolled the page, and may still be gliding: a scroll only stays put once that has ended. */
function goBackTo(top: number) {
  const until = performance.now() + 400;
  const hold = () => {
    if (window.scrollY !== top) window.scrollTo({ top, behavior: "instant" });
    if (performance.now() < until) requestAnimationFrame(hold);
  };
  hold();
}

/** A button in the corner that opens into a bar to drop things in, ask, or say what to change. Space twice opens it too. */
export function Chat({ officerId }: { officerId: string }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), panel = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");
  const [dragging, setDragging] = useState(false);
  /** Finished while closed. */
  const [unread, setUnread] = useState(false);
  const isOpen = useRef(false);
  const busy = turns.some((t) => t.step !== null);

  // The conversation stays in this tab, and only for this officer.
  const place = `ops-chat:${officerId}`;
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(place) ?? "[]") as Turn[];
      // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser has it
      if (saved.length) setTurns(saved.map((t) => (t.step === null ? t : { ...t, step: null, error: "The page was closed before this finished. Check the timeline for what was saved." })));
    } catch { /* Blocked or unreadable: start empty. */ }
    loaded.current = true;
  }, [place]);
  useEffect(() => {
    if (!loaded.current) return;
    try { sessionStorage.setItem(place, JSON.stringify(turns.slice(-20))); } catch { /* Full or blocked. It still works until the page reloads. */ }
  }, [place, turns]);

  // Phones only bring up the keyboard when the focus moves within the tap itself.
  const show = () => {
    flushSync(() => { isOpen.current = true; setOpen(true); setUnread(false); });
    input.current?.focus({ preventScroll: true });
  };
  const hide = (refocus: boolean) => {
    flushSync(() => { isOpen.current = false; setOpen(false); });
    if (refocus) button.current?.focus({ preventScroll: true });
  };
  const attach = (f: File | null | undefined) => {
    if (!f) return;
    if (f.size > MAX_FILE_BYTES) setProblem("That file is over 4 MB. Try a smaller one, or put it in the club’s Drive.");
    else { setFile(f); setProblem(""); }
    show();
  };

  const acts = useRef({ show, hide, attach });
  useEffect(() => { acts.current = { show, hide, attach }; });
  useEffect(() => {
    let first = { at: 0, scroll: 0 };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape" && isOpen.current) {
        // Closing the chat is all this Escape does.
        e.preventDefault();
        return acts.current.hide(Boolean(box.current?.contains(document.activeElement)));
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || isTyping(e.target)) return void (first.at = 0);
      if (e.key === "/") { e.preventDefault(); return acts.current.show(); }
      if (e.key !== " ") return void (first.at = 0);
      if (e.repeat) return;
      if (e.timeStamp - first.at > TWICE_MS) return void (first = { at: e.timeStamp, scroll: window.scrollY });
      e.preventDefault();
      goBackTo(first.scroll);
      first.at = 0;
      acts.current.show();
    };
    const onDown = (e: PointerEvent) => { if (isOpen.current && !box.current?.contains(e.target as Node)) acts.current.hide(false); };
    const onOver = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } };
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const onDrop = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setDragging(false); acts.current.attach(e.dataTransfer?.files[0]); } };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, []);
  // Follows the conversation down as it grows.
  useEffect(() => { panel.current?.scrollTo({ top: panel.current.scrollHeight }); }, [turns, open]);

  const send = async (message: string, added: File | null) => {
    if (busy || (!message.trim() && !added)) return;
    const id = crypto.randomUUID();
    const patch = (change: (t: Turn) => Partial<Turn>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change(t) } : t)));
    const earlier: ChatTurn[] = turns.slice(-MAX_TURNS).map((t) => ({
      you: t.you, file: t.file?.text ? t.file : undefined, answer: t.answer || t.error || "", did: t.changes.map((c) => (c.undone ? `${c.note.slice(0, 900)} (the officer undid this)` : c.note.slice(0, 900))),
    }));
    setTurns((all) => [...all, { id, you: message.trim(), file: added ? { name: added.name, text: "" } : undefined, step: "Sending", changes: [], answer: "", sources: [] }]);
    setText(""); setFile(null); setProblem("");
    let changed = false, finished = false;
    const on = (e: ChatEvent) => {
      if (e.type === "step") patch(() => ({ step: e.text }));
      else if (e.type === "file") patch((t) => ({ file: t.file && { ...t.file, text: e.text } }));
      else if (e.type === "change") { changed = true; patch((t) => ({ changes: [...t.changes.filter((c) => c.id !== e.change.id), e.change] })); }
      else { finished = true; patch(() => (e.type === "error" ? { step: null, error: e.text } : { step: null, answer: e.text, sources: e.sources })); }
    };
    try {
      const form = new FormData();
      form.set("chat", JSON.stringify({ message: message.trim(), turns: earlier }));
      if (added) form.set("file", added);
      const res = await fetch(`${BASE_PATH}/api/chat`, { method: "POST", body: form });
      if (!res.ok || !res.body) {
        const { error } = (await res.json().catch(() => ({}))) as { error?: string };
        on({ type: "error", text: error ?? (res.status === 413 ? "That file is too big to send." : "That didn’t work. Try again.") });
      } else {
        const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
        for (let rest = ""; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          const lines = (rest + value).split("\n");
          rest = lines.pop()!;
          for (const line of lines) on(JSON.parse(line) as ChatEvent);
        }
      }
    } catch { /* Said below. */ }
    if (!finished) on({ type: "error", text: "The connection dropped before this finished. Check the timeline for what was saved." });
    if (!isOpen.current) setUnread(true);
    if (changed) router.refresh();
  };

  const flip = async (turn: string, c: Change) => {
    const patch = (change: Partial<Change>) => setTurns((all) => all.map((t) => (t.id === turn ? { ...t, changes: t.changes.map((x) => (x.id === c.id ? { ...x, ...change } : x)) } : t)));
    if (c.did !== "changed") {
      const form = new FormData();
      form.set("id", c.id);
      const gone = (c.did === "deleted") !== Boolean(c.undone);
      await (gone ? restoreItem : deleteItem)(form);
      return patch({ undone: !c.undone });
    }
    const back = await putBack({ id: c.id, at: c.at, to: c.before! });
    if (!back) throw new Error("changed since");
    patch({ undone: !c.undone, before: back.before, at: back.at });
  };

  const onSubmit = (e: FormEvent) => { e.preventDefault(); void send(text, file); };
  const onKeyDown = (e: KeyPress) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text, file); } };

  return (
    <>
      <div className="chat" ref={box}>
        {!open && (
          <button ref={button} type="button" className="chat-button" onClick={show} aria-expanded={false} title="Or press space twice">
            <Icon d={TALK} size={18} />Agent
            {busy ? <span className="chat-dot busy"><span className="sr-only">working</span></span> : unread && <span className="chat-dot"><span className="sr-only">has answered</span></span>}
          </button>
        )}
        {open && (
          <div className="chat-open" role="dialog" aria-label="Agent">
            <div className="chat-panel" ref={panel}>
              <div className="chat-head">
                <strong>Agent</strong>
                {turns.length > 0 && !busy && <button type="button" className="chat-quiet" onClick={() => { setTurns([]); input.current?.focus(); }}>New chat</button>}
                <button type="button" className="icon-button" aria-label="Close" onClick={() => hide(true)}><Icon d={CLOSE} /></button>
              </div>
              {turns.length === 0 && (
                <div className="chat-start">
                  <p>Drop in anything, ask a question, or say what to change. Only you see this chat, but changes show in the timeline.</p>
                  {ASKS.map((ask) => <button key={ask} type="button" onClick={() => void send(ask, null)}>{ask}</button>)}
                </div>
              )}
              <div className="chat-turns" aria-live="polite">
                {turns.map((t) => (
                  <div key={t.id} className="chat-turn">
                    <div className="chat-you">{t.file && <span className="chat-file-name">{t.file.name}</span>}{t.you}</div>
                    {t.changes.map((c) => <ChangeCard key={c.id} change={c} flip={() => flip(t.id, c)} />)}
                    {t.answer && <p className="chat-answer">{t.answer}</p>}
                    {t.error && <p className="chat-answer error">{t.error}</p>}
                    {t.sources.length > 0 && <div className="chat-sources">{t.sources.map((s) => <Source key={`${s.label}${s.href ?? s.url ?? ""}`} source={s} />)}</div>}
                    {t.step !== null && <div className="chat-step"><i />{t.step}</div>}
                  </div>
                ))}
              </div>
            </div>
            {problem && <p className="chat-problem error" role="alert">{problem}</p>}
            {file && <div className="chat-file"><span>{file.name}</span><button type="button" className="icon-button" aria-label="Remove the file" onClick={() => { setFile(null); input.current?.focus(); }}><Icon d={CLOSE} size={16} /></button></div>}
            <form className="chat-bar" onSubmit={onSubmit}>
              <label className="icon-button" title="Add a file"><Icon d={CLIP} /><span className="sr-only">Add a file</span>
                <input className="sr-only" type="file" accept=".pdf,.docx,.txt,.md,.csv,.tsv,.json,.ics,.eml,.html,.vtt,.srt" onChange={(e) => { attach(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              <textarea ref={input} rows={1} aria-label="Message the agent" placeholder="Drop in, ask, or change" maxLength={MAX_MESSAGE} value={text}
                onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
                onPaste={(e) => { const f = e.clipboardData.files[0]; if (f) { e.preventDefault(); attach(f); } }} />
              <button type="submit" className="icon-button chat-send" aria-label="Send" disabled={busy || (!text.trim() && !file)}><Icon d={UP} /></button>
            </form>
          </div>
        )}
      </div>
      {dragging && <div className="chat-drop">Drop it anywhere</div>}
    </>
  );
}

/** What the agent did to one item, and a way to put it back. */
function ChangeCard({ change: c, flip }: { change: Change; flip: () => Promise<void> }) {
  const [state, setState] = useState<"" | "saving" | "failed">("");
  const gone = (c.did === "deleted") !== Boolean(c.undone) && c.did !== "changed";
  const about = state === "failed" ? "It has changed since, so it was left as it is."
    : c.did === "changed" ? (c.undone ? "Put back how it was" : c.detail ?? "Changed")
    : gone ? "Deleted" : c.did === "deleted" ? "Brought back" : c.kind === "memory" ? "Saved to memory" : `Added to ${c.kind === "task" ? "tasks" : "the calendar"}`;
  const onClick = () => { setState("saving"); flip().then(() => setState(""), () => setState("failed")); };
  return (
    <div className={`chat-change${gone ? " gone" : ""}`}>
      <span className={`role${c.role ? ` role-${c.role}` : ""}`}>{c.role && <RoleIcon role={c.role} size={16} />}{c.role ? ROLE_LABELS[c.role] : KIND[c.kind]}</span>
      <div>
        {gone ? <span className="chat-title">{c.title}</span> : <Link className="chat-title" href={c.kind === "memory" ? "/memory" : `/?item=${c.id}`}>{c.title}</Link>}
        <small>{about}</small>
      </div>
      {state !== "failed" && <button type="button" className="chat-quiet" disabled={state === "saving"} onClick={onClick}>{c.undone ? "Redo" : c.did === "added" ? "Delete" : "Undo"}</button>}
    </div>
  );
}

const Source = ({ source: { label, href, url } }: { source: ChatSource }) =>
  href ? <Link href={href}>{label}</Link> : url ? <a href={url} target="_blank" rel="noreferrer">{label}</a> : <span>{label}</span>;
