"use client";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { deleteItem, restoreItem } from "@/app/memory/actions";
import { useToast } from "./toast";

/** Deletes an item, closes the sidebar, and offers to undo it. */
export function DeleteButton({ id, closeHref }: { id: string; closeHref: string }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const form = () => { const f = new FormData(); f.set("id", id); return f; };
  return (
    <button type="button" disabled={pending} onClick={() => start(async () => {
      try {
        await deleteItem(form());
      } catch {
        toast({ text: "Couldn't delete it. Try again." });
        return;
      }
      toast({ text: "Deleted. The agent won't add it back.", undo: async () => { await restoreItem(form()); router.refresh(); } });
      router.push(closeHref, { scroll: false });
    })}>{pending ? "Deleting…" : "Delete"}</button>
  );
}
