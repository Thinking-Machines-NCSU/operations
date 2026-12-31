"use client";
import type { ClubItem } from "@operations/core";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { deleteItem, restoreItem, setDone } from "@/app/memory/actions";
import { BASE_PATH } from "@/lib/paths";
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
  /** The address with this item open, or with none. */
  hrefFor: (id: string | null) => string;
  close: () => void;
  /** Whether an event has a meeting page, which opens instead of the sidebar. */
  hasPage: (id: string) => boolean;
  addPage: (id: string) => void;
  params: { get: (key: string) => string | null };
  /** Goes to another address on this page right away. */
  moveTo: (href: string) => void;
  /** These show right away and are saved in the background. If saving fails, the item goes back to how it was. */
  markDone: (item: Item, done: boolean) => void;
  remove: (item: Item) => void;
};
const ItemsContext = createContext<Items | null>(null);
export const useItems = () => useContext(ItemsContext)!;

/** Holds a page's tasks and events, and which one is open, so clicks don't wait for the server. */
export function ItemsProvider({ items: sent, pages, children }: { items: Item[]; /** The events with a meeting page. */ pages: string[]; children: ReactNode }) {
  const { path, params, moveTo } = useAddress();
  const toast = useToast();
  const [pending, setPending] = useState<Pending[]>([]);
  const [last, setLast] = useState(sent);
  const [started, setStarted] = useState<string[]>([]);
  if (last !== sent) {
    setLast(sent);
    setPending(pending.filter((p) => !p.saved));
  }
  const items = pending.reduce(apply, sent);
  const asked = params.get("item");
  const openId = asked && /^[0-9a-f-]{36}$/.test(asked) ? asked : null;
  const hrefFor = (id: string | null) => {
    const q = new URLSearchParams(params.toString());
    q.delete("item");
    if (id) q.set("item", id);
    return q.size ? `${path}?${q}` : path;
  };
  const close = () => moveTo(hrefFor(null));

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
  const run = (text: string, act: () => Promise<void>, undo: () => Promise<void>) => {
    close();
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
    run(done ? "Marked done." : "Back on the list.", mark(done), mark(!done));
  };
  const remove = (item: Item) => {
    // A finished task isn't in the lists, so bringing it back changes nothing there.
    const back = item.done ? { remove: item.id } : adding(item);
    run("Deleted. The agent won't add it back.", () => save({ remove: item.id }, deleteItem, item.id), () => save(back, restoreItem, item.id));
  };
  return <ItemsContext value={{ items, openId, hrefFor, close, hasPage: (id) => pages.includes(id) || started.includes(id), addPage: (id) => setStarted((all) => [...all, id]), params, moveTo, markDone, remove }}>{children}</ItemsContext>;
}

/** Opens an item's sidebar, or closes it if it's already open. */
export function ItemLink({ item, children, ...rest }: { item: string; id?: string; className?: string; title?: string; children: ReactNode }) {
  const { openId, hrefFor, moveTo, hasPage } = useItems();
  const href = hrefFor(item === openId ? null : item);
  return (
    <Link {...rest} href={href} prefetch={false} scroll={false} aria-current={item === openId ? "true" : undefined}
      onPointerEnter={() => (hasPage(item) ? warmMeeting : warmDetails)(item)} onNavigate={(e) => { e.preventDefault(); moveTo(href); }}>{children}</Link>
  );
}
