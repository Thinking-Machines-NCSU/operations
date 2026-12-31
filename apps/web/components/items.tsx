"use client";
import type { ClubItem } from "@operations/core";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { deleteItem, restoreItem, setDone } from "@/app/memory/actions";
import { BASE_PATH } from "@/lib/paths";
import { warmDraft, type DraftMark } from "./draft/data";
import { warmDetails } from "./item-details";
import { warmMeeting } from "./meeting/data";
import { useToast } from "./toast";

/** What the pages and the sidebar show of a task or event. */
export type Item = Pick<ClubItem, "id" | "kind" | "title" | "role" | "assignee" | "date" | "startTime" | "endTime" | "location" | "notes" | "done" | "calendar">;

/**
 * The address, and a way to change it without asking the server. Next's own useSearchParams falls behind while something
 * is being saved. The sidebar would then still show the last item, and its buttons would act on that one.
 */
function useAddress() {
  const path = usePathname();
  const known = useSearchParams();
  /** Set from when the address changes until Next catches up. */
  const [ahead, setAhead] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (known.toString() === new URLSearchParams(window.location.search).toString()) setAhead(null);
  }, [known]);
  useEffect(() => {
    const onPop = () => { if (window.location.pathname === BASE_PATH + (path === "/" ? "" : path)) setAhead(window.location.search); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [path]);
  const moveTo = (href: string) => {
    const query = href.indexOf("?");
    setAhead(query < 0 ? "" : href.slice(query));
    window.history.pushState(null, "", BASE_PATH + (href.startsWith("/?") ? href.slice(1) : href === "/" ? "" : href));
  };
  return { path, params: ahead === null ? known : new URLSearchParams(ahead), moveTo };
}

/** Shown over what the server sent until it's saved and the server's own version arrives. */
type Change = { remove: string } | { add: Item; at: number };
type Pending = { change: Change; saved: boolean };
const apply = (items: Item[], { change: c }: Pending) => {
  if ("remove" in c) return items.filter((i) => i.id !== c.remove);
  const others = items.filter((i) => i.id !== c.add.id);
  return [...others.slice(0, c.at), c.add, ...others.slice(c.at)];
};

type Items = {
  items: Item[];
  /** The item in the address. Its sidebar is open. */
  openId: string | null;
  /** The meeting shown beside the list on the Meetings page, if the address has one. */
  meetingId: string | null;
  /** The address with this item open, or with none. `page` says it has a meeting page before the list knows. */
  hrefFor: (id: string | null, page?: boolean) => string;
  close: () => void;
  /** Whether an event has a meeting page, which opens instead of the sidebar. */
  hasPage: (id: string) => boolean;
  addPage: (id: string) => void;
  /** The tasks with something written and not sent yet. */
  drafts: Record<string, DraftMark | undefined>;
  setDraft: (id: string, mark: DraftMark | undefined) => void;
  /** Takes a task off the lists that the server already finished. */
  finished: (id: string) => void;
  params: { get: (key: string) => string | null };
  /** Goes to another address on this page right away, unless what's open asks to stay. `stays` means it stays open. */
  moveTo: (href: string, stays?: boolean) => void;
  /** Says whether what's open may close. */
  mayLeave: RefObject<(() => boolean) | null>;
  /** These show right away and are saved in the background. If saving fails, the item goes back to how it was. */
  markDone: (item: Item, done: boolean) => void;
  remove: (item: Item) => void;
};
const ItemsContext = createContext<Items | null>(null);
export const useItems = () => useContext(ItemsContext)!;

/** Holds a page's tasks and events, and which one is open, so clicks don't wait for the server. */
export function ItemsProvider({ items: sent, pages, drafts: sentDrafts, split = false, children }: {
  items: Item[]; /** The events with a meeting page. */ pages: string[]; drafts: Record<string, DraftMark | undefined>;
  /** Meetings open beside the list, and tasks over that. */ split?: boolean; children: ReactNode;
}) {
  const { path, params, moveTo: move } = useAddress();
  const mayLeave = useRef<(() => boolean) | null>(null);
  const moveTo = (href: string, stays = false) => { if (stays || !mayLeave.current || mayLeave.current()) move(href); };
  const toast = useToast();
  const [pending, setPending] = useState<Pending[]>([]);
  const [last, setLast] = useState(sent);
  const [started, setStarted] = useState<string[]>([]);
  /** What changed here since the server's list. */
  const [marks, setMarks] = useState<Record<string, DraftMark | undefined>>({});
  if (last !== sent) {
    setLast(sent);
    setPending(pending.filter((p) => !p.saved));
    setMarks({});
  }
  const items = pending.reduce(apply, sent);
  const hasPage = (id: string) => pages.includes(id) || started.includes(id);
  const asked = (key: string) => { const id = params.get(key); return id && /^[0-9a-f-]{36}$/.test(id) ? id : null; };
  // An address from before meetings opened beside the list, or from another page, may still have one as its item.
  const item = asked("item"), meetingId = split ? (item && hasPage(item) ? item : asked("meeting")) : null;
  const openId = item === meetingId ? null : item;
  const hrefFor = (id: string | null, page = id !== null && hasPage(id)) => {
    const q = new URLSearchParams(params.toString());
    q.delete("item");
    if (split && meetingId) q.set("meeting", meetingId);
    if (id) q.set(split && page ? "meeting" : "item", id);
    return q.size ? `${path}?${q}` : path;
  };
  const close = () => moveTo(hrefFor(null), split);

  const save = async (change: Change, act: (form: FormData) => Promise<void>, id: string, fields: Record<string, string> = {}) => {
    setPending((all) => [...all, { change, saved: false }]);
    const form = new FormData();
    for (const [k, v] of Object.entries({ id, ...fields })) form.set(k, v);
    try {
      await act(form);
      setPending((all) => all.map((p) => (p.change === change ? { change, saved: true } : p)));
    } catch (e) {
      setPending((all) => all.filter((p) => p.change !== change));
      throw e;
    }
  };
  const run = (item: Item, text: string, act: () => Promise<void>, undo: () => Promise<void>) => {
    if (item.id === meetingId) moveTo(path); else close();
    toast({ text, undo });
    act().catch(() => toast({ text: "That didn't work. Try again." }));
  };
  const adding = (item: Item): Change => {
    const at = items.findIndex((i) => i.id === item.id);
    if (at >= 0) return { add: item, at };
    // Wasn't in view: goes after everything due by then.
    const later = items.findIndex((i) => (i.date ?? "9") > (item.date ?? "9"));
    return { add: item, at: later < 0 ? items.length : later };
  };
  const markDone = (item: Item, done: boolean) => {
    const back = adding({ ...item, done: false });
    const mark = (to: boolean) => () => save(to ? { remove: item.id } : back, setDone, item.id, { done: String(to) });
    run(item, done ? "Marked done." : "Back on the list.", mark(done), mark(!done));
  };
  const remove = (item: Item) => {
    // A finished task isn't in the lists, so bringing it back changes nothing there.
    const back = item.done ? { remove: item.id } : adding(item);
    run(item, "Deleted. The agent won't add it back.", () => save({ remove: item.id }, deleteItem, item.id), () => save(back, restoreItem, item.id));
  };
  return <ItemsContext value={{
    items, openId, meetingId, hrefFor, close, hasPage, addPage: (id) => setStarted((all) => [...all, id]),
    drafts: { ...sentDrafts, ...marks }, setDraft: (id, mark) => setMarks((all) => ({ ...all, [id]: mark })), 
    finished: (id) => setPending((all) => [...all, { change: { remove: id }, saved: true }]), params, moveTo, mayLeave, markDone, remove,
  }}>{children}</ItemsContext>;
}

/** Opens an item's sidebar, or closes it if it's already open. */
export function ItemLink({ item, children, ...rest }: { item: string; id?: string; className?: string; title?: string; children: ReactNode }) {
  const { openId, meetingId, hrefFor, moveTo, hasPage, drafts } = useItems();
  const open = item === openId || item === meetingId;
  // On the Meetings page a task opens over the meeting, which stays.
  const href = item === openId ? hrefFor(null) : hrefFor(item), stays = open || (meetingId !== null && !hasPage(item));
  return (
    <Link {...rest} href={href} prefetch={false} scroll={false} aria-current={open ? "true" : undefined}
      onPointerEnter={() => { (hasPage(item) ? warmMeeting : warmDetails)(item); if (drafts[item]) warmDraft(item); }} onNavigate={(e) => { e.preventDefault(); moveTo(href, stays); }}>{children}</Link>
  );
}
