"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MeetingFailure, MeetingView, PageSaved } from "@/lib/meetings/view";
import { BASE_PATH } from "@/lib/paths";

export class MeetingFailed extends Error {
  constructor(readonly failure: MeetingFailure) { super(failure.error); }
}
export const OFFLINE: MeetingFailure = { error: "Can't reach the app. Check your connection.", code: "failed" };

/** One request about a meeting. Fails with what to tell the officer. `last` lets it finish after the page is gone. */
export const ask = <T = MeetingView>(ref: string, method = "GET", body?: object, last = false) => request<T>(`meetings${ref && `/${ref}`}`, method, body, last);

export async function request<T>(path: string, method: string, body?: object, last = false): Promise<T> {
  const r = await fetch(`${BASE_PATH}/api/${path}`, {
    method, cache: "no-store", ...(body && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    // Browsers only let small ones outlive the page.
    keepalive: last && JSON.stringify(body ?? "").length < 60_000,
  }).catch(() => { throw new MeetingFailed(OFFLINE); });
  if (r.status === 204) return null as T;
  const said = await r.json().catch(() => null);
  if (!r.ok || !said) throw new MeetingFailed(said?.error ? said : OFFLINE);
  return said;
}

/** The last save of a page that was closed. Opening it again waits, so it doesn't show how it was before. */
export const leaving = new Map<string, Promise<unknown>>();
const FRESH_MS = 10_000;
const warm = new Map<string, { at: number; got: Promise<MeetingView> }>();
function load(id: string, maxAge = 0) {
  const last = warm.get(id);
  if (last && Date.now() - last.at < maxAge) return last.got;
  const got = Promise.resolve(leaving.get(id)).then(() => ask(id));
  warm.set(id, { at: Date.now(), got });
  got.catch(() => warm.delete(id));
  return got;
}
/** Pointing at a meeting starts loading it. */
export const warmMeeting = (id: string) => { load(id, FRESH_MS).catch(() => {}); };

/** A meeting, by its event's id. */
export function useMeeting(id: string) {
  const [view, setView] = useState<MeetingView | null>(null);
  const [failure, setFailure] = useState<MeetingFailure | null>(null);
  const alive = useRef(true);
  const reload = useCallback(async (maxAge = 0) => {
    try {
      const got = await load(id, maxAge);
      if (alive.current) { setView(got); setFailure(null); }
      return got;
    } catch (e) {
      if (alive.current) setFailure(e instanceof MeetingFailed ? e.failure : OFFLINE);
      return null;
    }
  }, [id]);
  useEffect(() => {
    alive.current = true;
    void reload(FRESH_MS);
    return () => { alive.current = false; };
  }, [reload]);
  return { view, setView, failure, reload };
}

export type SaveState = { is: "saved" | "saving" } | { is: "stuck"; why: MeetingFailure };
type Conflict = { body: string; version: string };

const WAIT_MS = 900, RETRY_MS = 6000;

/** Saves a page or draft while it's being written: a moment after typing stops, one save at a time, and once more on the way out. */
export function useAutosave(id: string, onConflict: (now: Conflict) => void, put = (body: string, version: string, last: boolean) => ask<PageSaved>(id, "PUT", { body, version }, last)) {
  const [state, setState] = useState<SaveState>({ is: "saved" });
  const conflicted = useRef(onConflict);
  useEffect(() => { conflicted.current = onConflict; });
  const [saver] = useState(() => {
    let version = "", saved = "", wanted = "", timer: ReturnType<typeof setTimeout> | undefined, busy: Promise<void> | null = null, held = false;
    const dirty = () => wanted !== saved;
    const send = async (last = false): Promise<void> => {
      clearTimeout(timer);
      if (busy) { await busy; return dirty() && !held ? send(last) : undefined; }
      if (!dirty() || held) return;
      const body = wanted;
      busy = put(body, version, last).then((r) => {
        version = r.version;
        saved = body;
        if (!dirty()) setState({ is: "saved" });
        else timer = setTimeout(() => void send(), WAIT_MS);
      }, (e: unknown) => {
        const why = e instanceof MeetingFailed ? e.failure : OFFLINE;
        setState({ is: "stuck", why });
        if (why.code === "changed" && why.now) { held = true; conflicted.current(why.now); }
        // The rest needs something from the officer first.
        else if (why.code === "failed") timer = setTimeout(() => void send(), RETRY_MS);
      });
      await busy;
      busy = null;
    };
    return {
      dirty,
      /** The page as the server has it. */
      start(now: Conflict) { clearTimeout(timer); saved = wanted = now.body; version = now.version; held = false; setState({ is: "saved" }); },
      version: () => version,
      change(body: string) {
        wanted = body;
        clearTimeout(timer);
        if (held) return;
        if (!dirty()) { if (!busy) setState({ is: "saved" }); return; }
        setState({ is: "saving" });
        timer = setTimeout(() => void send(), WAIT_MS);
      },
      /** Saves this one over the one someone else saved. Theirs stays in the changes. */
      over(now: Conflict) { version = now.version; saved = now.body; held = false; setState({ is: "saving" }); return send(); },
      now: send,
      leave() {
        if (!dirty() || held) return;
        const done = send(true).finally(() => { if (leaving.get(id) === done) leaving.delete(id); });
        leaving.set(id, done);
        warm.delete(id);
      },
    };
  });
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") void saver.now(true); };
    const onLeave = (e: BeforeUnloadEvent) => { if (saver.dirty()) { void saver.now(true); e.preventDefault(); } };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
      saver.leave();
    };
  }, [saver]);
  return { state, saver };
}
