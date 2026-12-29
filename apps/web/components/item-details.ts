"use client";
import { useCallback, useEffect, useState } from "react";
import { BASE_PATH } from "@/lib/paths";
import type { Item } from "./items";

export type SourceMessage = { id: string; from: string; at: string; text: string };
export type SourceView = SourceMessage & {
  app: string | null; context: string | null; url: string | null;
  before: SourceMessage[]; after: SourceMessage[];
  /** For a quoted part of a doc: how it reads now, if that's different. */
  now: string | null;
};
/** What an item's sidebar gets from the server. `sharing` is what Google Calendar still has to do about an event. */
export type ItemDetails = { item: Item; sources: SourceView[]; sharing: string | null };

/** Pointing at an item starts loading it. A click this soon after uses that. */
const FRESH_MS = 10_000;
type Entry = { at: number; got: Promise<ItemDetails | null>; value?: ItemDetails | null };
const entries = new Map<string, Entry>();

async function ask(id: string): Promise<ItemDetails | null> {
  const r = await fetch(`${BASE_PATH}/api/items/${id}`, { cache: "no-store" });
  if (r.status === 401) window.location.assign(`${BASE_PATH}/login`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`item details: ${r.status}`);
  return r.json();
}

function load(id: string, maxAge = FRESH_MS) {
  const last = entries.get(id);
  if (last && Date.now() - last.at < maxAge) return last.got;
  const entry: Entry = { at: Date.now(), got: ask(id), value: last?.value };
  entries.set(id, entry);
  entry.got.then((value) => { entry.value = value; }, () => { entry.at = 0; });
  return entry.got;
}
export const warmDetails = (id: string) => { load(id).catch(() => {}); };

/** An item's details: what was loaded before right away, then the latest. Undefined while loading, null if it's gone. */
export function useItemDetails(id: string) {
  const [state, setState] = useState<{ id: string; details?: ItemDetails | null; failed?: boolean }>({ id });
  const reload = useCallback(async (maxAge = 0) => {
    try {
      const details = await load(id, maxAge);
      setState({ id, details });
    } catch {
      setState((s) => ({ id, details: s.id === id ? s.details : undefined, failed: true }));
    }
  }, [id]);
  useEffect(() => { void reload(FRESH_MS); }, [reload]);
  const current = state.id === id ? state : { id, details: undefined, failed: false };
  return { details: current.details ?? (current.details === null ? null : entries.get(id)?.value), failed: Boolean(current.failed), reload };
}
