"use client";
import { useState } from "react";
import { useItems } from "../items";
import { MeetingFailed } from "../meeting/data";
import { useToast } from "../toast";
import { askDraft, forgetDraft, KIND_NAMES } from "./data";

/** Starts an empty post for a task. Email replies come from the agent, since they answer something. */
export function StartDraft({ id }: { id: string }) {
  const { setDraft } = useItems();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const start = async (kind: "discord" | "instagram") => {
    setBusy(true);
    try {
      forgetDraft(id);
      const { status } = await askDraft(id, "POST", { do: "start", kind });
      setDraft(id, { kind, status });
    } catch (e) {
      toast({ text: e instanceof MeetingFailed ? e.failure.error : "That didn't work. Try again." });
      setBusy(false);
    }
  };
  return (
    <section>
      <h3>Write a draft</h3>
      <div className="draft-actions">{(["discord", "instagram"] as const).map((k) => <button key={k} type="button" disabled={busy} onClick={() => void start(k)}>{KIND_NAMES[k]}</button>)}</div>
    </section>
  );
}
