"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftView } from "@/lib/drafts/view";
import { activityTime } from "../dates";
import { useItems } from "../items";
import { MeetingFailed, useAutosave, type SaveState } from "../meeting/data";
import { Bar } from "../skeleton";
import { useToast } from "../toast";
import { askDraft, forgetDraft, isGoing, isOver, saveKey, useDraft } from "./data";
import { Preview } from "./preview";

const POLL_MS = 5000;
type Doing = "send" | "gmail" | "take-back" | "discard" | "posted" | "there" | "not-there";

/** A task's draft, as it will look, with the buttons that send it. Written changes save themselves. */
export function Draft({ id, onState, onFinished }: { id: string; onState?: (state: SaveState) => void; /** It went out, was discarded or was taken back, so the task changed too. */ onFinished?: () => unknown }) {
  const { drafts, setDraft, finished, mayLeave } = useItems();
  const { view, setView, failure, reload } = useDraft(id);
  const toast = useToast();
  const router = useRouter();
  const [text, setText] = useState("");
  const written = useRef("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<{ body: string; version: string } | null>(null);
  const { state, saver } = useAutosave(saveKey(id), setConflict, (body, version, last) => {
    forgetDraft(id);
    return askDraft(id, "PUT", { text: body, version }, last).catch((e: unknown) => {
      const now = e instanceof MeetingFailed ? (e.failure as { now?: unknown }).now as DraftView | undefined : undefined;
      if (!now) throw e;
      setView(now);
      throw new MeetingFailed({ error: (e as MeetingFailed).failure.error, code: "changed", now: { body: now.text, version: now.version } });
    });
  });
  const said = useRef(onState);
  useEffect(() => { said.current = onState; });
  useEffect(() => { said.current?.(state); }, [state]);

  const write = (now: string) => { written.current = now; setText(now); };
  const show = useCallback((now: { body: string; version: string }) => { saver.start(now); written.current = now.body; setText(now.body); }, [saver]);
  const mark = drafts[id];
  const known = useRef(mark);
  useEffect(() => { known.current = mark; });
  /** The draft as the server has it now. Words not saved yet stay. */
  const got = useCallback((now: DraftView) => {
    if (!saver.dirty()) show({ body: now.text, version: now.version });
    const last = known.current;
    if (last?.status !== now.status || last.kind !== now.kind) setDraft(id, { kind: now.kind, status: now.status });
  }, [id, saver, setDraft, show]);
  const seen = useRef<DraftView | null>(null);
  useEffect(() => { if (view && view !== seen.current) { seen.current = view; got(view); } }, [view, got]);

  // The lists change here, without asking the server for the whole page again. A refresh that's still running when someone
  // goes to another page makes Next load this one again instead.
  const settle = useRef<(now: DraftView | null) => void>(() => {});
  useEffect(() => { settle.current = (now) => { if (now?.status === "sent") finished(id); onFinished?.(); }; });
  const settled = useCallback((now: DraftView | null) => settle.current(now), []);

  const going = view !== null && isGoing(view.status) && !view.lost;
  useEffect(() => {
    if (!going) return;
    const timer = setInterval(() => void reload().then((now) => {
      if (!now || isGoing(now.status)) return;
      if (isOver(now.status)) toast({ text: now.status === "sent" ? "Sent. The task is done." : "It's in Gmail as a draft. Finish and send it there." });
      settled(now);
    }), POLL_MS);
    return () => clearInterval(timer);
  }, [going, reload, settled, toast]);
  useEffect(() => {
    const onBack = () => { if (document.visibilityState === "visible" && !saver.dirty()) void reload(); };
    document.addEventListener("visibilitychange", onBack);
    return () => document.removeEventListener("visibilitychange", onBack);
  }, [reload, saver]);
  useEffect(() => {
    if (state.is !== "stuck") return;
    const before = mayLeave.current;
    const ask = () => !saver.dirty() || window.confirm(`Your last changes to this draft aren't saved. ${state.why.error} Leave it anyway?`);
    mayLeave.current = ask;
    return () => { if (mayLeave.current === ask) mayLeave.current = before; };
  }, [mayLeave, saver, state]);

  const run = async (work: () => Promise<DraftView | null>) => {
    setBusy(true);
    try {
      forgetDraft(id);
      const now = await work();
      if (now) setView(now); else setDraft(id, undefined);
      return { now };
    } catch (e) {
      const f = e instanceof MeetingFailed ? e.failure : null, now = (f as { now?: unknown } | null)?.now as DraftView | undefined;
      toast({ text: f?.error ?? "That didn't work. Try again." });
      if (now) setView(now); else if (f?.code !== "failed") void reload();
      return null;
    } finally { setBusy(false); }
  };
  /** Saves what's written first. False if it couldn't. */
  const saved = async (what: string) => {
    await saver.now();
    if (!saver.dirty()) return true;
    toast({ text: `Your last changes aren't saved yet, so ${what}.` });
    return false;
  };
  const act = async (what: Doing) => {
    const sends = what === "send" || what === "gmail";
    setBusy(true);
    if (sends && !(await saved("nothing was sent"))) return setBusy(false);
    const done = await run(() => askDraft<DraftView | null>(id, "POST", { do: what, ...(sends && { version: saver.version() }) }));
    if (!done) return;
    if (what === "posted") toast({ text: "Marked as posted. The task is done.", undo: async () => { const back = await askDraft(id, "POST", { do: "take-back" }); setDraft(id, { kind: back.kind, status: back.status }); router.refresh(); } });
    if (what === "discard") toast({ text: "Draft discarded. The task is still there." });
    if (!done.now || !isGoing(done.now.status)) settled(done.now);
  };
  const everyone = async (on: boolean) => {
    if (await saved("that wasn't changed")) await run(() => askDraft(id, "PUT", { text: written.current, version: saver.version(), everyone: on }));
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(written.current); toast({ text: "Copied. Mark it as posted once it's up." }); } catch { toast({ text: "Your browser didn't allow copying. Select the text and copy it." }); }
  };

  if (!view) {
    return failure ? <p className="muted">{failure.code === "gone" ? "This draft was sent or discarded." : <>{failure.error} <button type="button" onClick={() => void reload()}>Try again</button></>}</p>
      : <div className="bones" aria-busy="true"><span className="sr-only" role="status">Loading</span><Bar width="40%" /><Bar width="100%" /><Bar width="88%" /></div>;
  }
  const { email, kind, status } = view, editable = status === "draft" || status === "failed", empty = !text.trim();
  const button = (what: Doing, label: string, main = false) => <button type="button" className={main ? "primary" : undefined} disabled={busy || (empty && ["send", "gmail", "posted"].includes(what))} onClick={() => void act(what)}>{label}</button>;
  return (
    <div className="draft">
      {conflict && (
        <div className="draft-notice" role="alert">
          <p>Someone else changed this draft while you were writing. Which one should stay?</p>
          <button type="button" className="primary" onClick={() => { const c = conflict; setConflict(null); void saver.over(c); }}>Keep mine</button>
          <button type="button" onClick={() => { const c = conflict; setConflict(null); show(c); }}>Use theirs</button>
        </div>
      )}
      {state.is === "stuck" && !conflict && <p className="error" role="alert">{state.why.error}</p>}
      {status === "failed" && <p className="error" role="alert">Not sent. {view.error}</p>}
      {email?.answered && editable && <p className="error">The club has already written in this thread since that email. Read it before you send another.</p>}
      {email?.replyToDiffers && editable && <p className="error">This goes to {email.to.join(", ")}, which the sender asked for. The email came from {email.replyToDiffers}.</p>}
      <Preview view={view} text={text} fixed={!editable} onChange={(now) => { write(now); saver.change(now); }} />
      {editable && /\[[^\]\n]+\]/.test(text) && <p className="error">Fill in the parts in [brackets] before you send this.</p>}
      {editable && email && email.others.length > 0 && (
        <label className="draft-all"><input type="checkbox" checked={email.cc.length > 0} disabled={busy} onChange={(e) => void everyone(e.target.checked)} /> Also copy everyone else on the email: {email.others.join(", ")}</label>
      )}
      {editable && conflict === null && (
        <div className="draft-actions">
          {kind === "email" ? <>{button("send", "Send now", true)}{button("gmail", "Put in Gmail")}</>
            : view.canSend ? <>{button("send", "Post it", true)}<button type="button" disabled={empty} onClick={() => void copy()}>Copy</button></>
              : <><button type="button" className="primary" disabled={empty} onClick={() => void copy()}>{kind === "instagram" ? "Copy caption" : "Copy post"}</button>{button("posted", "I posted it")}</>}
          <button type="button" disabled={busy} onClick={() => { if (empty || window.confirm("Discard this draft? It can't be brought back.")) void act("discard"); }}>Discard draft</button>
        </div>
      )}
      {going && (
        <div className="draft-actions">
          <span role="status">{view.mode === "draft" ? "Putting it in Gmail" : kind === "email" ? "Sending" : "Posting"}. This can take a minute or two.</span>
          {status === "approved" && button("take-back", "Take it back")}
        </div>
      )}
      {view.lost && (
        <>
          <p className="error" role="alert">Check {kind === "email" ? "Gmail" : "Discord"}. We don&apos;t know if this was {view.mode === "draft" ? "saved as a draft" : kind === "email" ? "sent" : "posted"}, so it won&apos;t be tried again.</p>
          <div className="draft-actions">{button("there", "It's there")}{button("not-there", "It's not there")}</div>
        </>
      )}
      {isOver(status) && <p role="status">{status === "drafted" ? "It's in Gmail as a draft." : kind === "email" ? "Sent." : "Posted."}</p>}
      {view.changed && <p className="muted small">Last changed by {view.changed.who}{view.changed.via && ` with ${view.changed.via}`}, {activityTime(new Date(view.changed.at)).replace("Just now", "just now")}</p>}
    </div>
  );
}
