"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DraftSummary, DraftView } from "@/lib/drafts/view";
import { leaving, MeetingFailed, OFFLINE, request } from "../meeting/data";

/** What the lists know of a task's draft. */
export type DraftMark = DraftSummary;

export const KIND_NAMES: Record<DraftView["kind"], string> = { email: "Email", discord: "Discord post", instagram: "Instagram caption" };
/** On its way to Gmail or Discord. */
export const isGoing = (status: DraftView["status"]) => status === "approved" || status === "sending";
export const isOver = (status: DraftView["status"]) => status === "sent" || status === "drafted";

/** One request about a task's draft. Null once the draft is gone. */
export const askDraft = <T extends DraftView | null = DraftView>(task: string, method = "GET", body?: object, last = false) => request<T>(`drafts/${task}`, method, body, last);

/** Its last save is kept under this name, apart from a meeting page's. */
export const saveKey = (task: string) => `draft:${task}`;
const FRESH_MS = 10_000;
const warm = new Map<string, { at: number; got: Promise<DraftView> }>();
function load(task: string, maxAge = 0) {
  const last = warm.get(task), save = leaving.get(saveKey(task));
  if (!save && last && Date.now() - last.at < maxAge) return last.got;
  const got = Promise.resolve(save).then(() => askDraft(task));
  warm.set(task, { at: Date.now(), got });
  got.catch(() => warm.delete(task));
  return got;
}
/** Pointing at a task starts loading its draft. */
export const warmDraft = (task: string) => { load(task, FRESH_MS).catch(() => {}); };
export const forgetDraft = (task: string) => { warm.delete(task); };

/** A task's draft. */
export function useDraft(task: string) {
  const [view, setView] = useState<DraftView | null>(null);
  const [failure, setFailure] = useState<MeetingFailed["failure"] | null>(null);
  const alive = useRef(true);
  const reload = useCallback(async (maxAge = 0) => {
    try {
      const got = await load(task, maxAge);
      if (alive.current) { setView(got); setFailure(null); }
      return got;
    } catch (e) {
      if (alive.current) setFailure(e instanceof MeetingFailed ? e.failure : OFFLINE);
      return null;
    }
  }, [task]);
  useEffect(() => {
    alive.current = true;
    void reload(FRESH_MS);
    return () => { alive.current = false; };
  }, [reload]);
  return { view, setView, failure, reload };
}
