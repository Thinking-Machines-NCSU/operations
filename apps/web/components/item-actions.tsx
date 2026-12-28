"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { deleteItem, restoreItem, setDone } from "@/app/memory/actions";
import { useToast } from "./toast";

/** What an officer can do to an item. Both close the sidebar and can be undone. */
export function ItemActions({ id, done, closeHref }: { id: string; /** Null for events, which can't be done. */ done: boolean | null; closeHref: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const form = (fields: Record<string, string> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ id, ...fields })) f.set(k, v);
    return f;
  };
  const run = (act: () => Promise<void>, undo: () => Promise<void>, text: string) => start(async () => {
    try {
      await act();
    } catch {
      toast({ text: "That didn't work. Try again." });
      return;
    }
    toast({ text, undo: async () => { await undo(); router.refresh(); } });
    router.push(closeHref, { scroll: false });
  });
  const mark = (to: boolean) => () => setDone(form({ done: String(to) }));
  return (
    <>
      {done !== null && (
        <button type="button" className={done ? undefined : "primary"} disabled={pending} onClick={() => run(mark(!done), mark(done), done ? "Back on the list." : "Marked done.")}>
          {done ? "Not done yet" : "Mark done"}
        </button>
      )}
      <button type="button" disabled={pending} onClick={() => run(() => deleteItem(form()), () => restoreItem(form()), "Deleted. The agent won't add it back.")}>Delete</button>
    </>
  );
}
