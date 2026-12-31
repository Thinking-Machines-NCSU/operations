"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useItems, type Item } from "../items";
import { useToast } from "../toast";
import { ask, MeetingFailed } from "./data";

/** Gives an event a meeting page and opens it. */
export function StartPage({ id, date, calendar, className }: { id: string; date: string; calendar: Item["calendar"]; className?: string }) {
  const { addPage, hrefFor, moveTo } = useItems();
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const start = async () => {
    setBusy(true);
    try {
      await ask("", "POST", { event: id, date, kind: calendar === "officers" ? "officers" : "members" });
      addPage(id);
      moveTo(hrefFor(id, true));
      router.refresh();
    } catch (e) {
      toast({ text: e instanceof MeetingFailed ? e.failure.error : "That didn't work. Try again." });
      setBusy(false);
    }
  };
  return <button type="button" className={className} disabled={busy} onClick={() => void start()}>{busy ? "Starting…" : "Start a page"}</button>;
}
