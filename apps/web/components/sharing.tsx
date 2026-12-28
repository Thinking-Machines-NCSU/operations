"use client";
import type { ClubCalendar } from "@operations/core";
import { useRouter } from "next/navigation";
import { useOptimistic, useTransition } from "react";
import { publish } from "@/app/calendar/actions";
import { useToast } from "./toast";

type Choice = ClubCalendar | "none";
const CHOICES: { to: Choice; name: string; about: string; done: string }[] = [
  { to: "members", name: "Everyone", about: "On the members' Google calendar, which anyone with the link can see. Shows the title, time and place, not the notes.", done: "Now everyone can see it." },
  { to: "officers", name: "Officers", about: "On the officers' Google calendar.", done: "Now only officers can see it." },
  { to: "none", name: "Only in this app", about: "Not on Google Calendar.", done: "Now it's only in this app." },
];

/** Which Google calendar shows an event. A choice takes effect right away and can be undone. */
export function Sharing({ id, calendar, status }: { id: string; calendar: ClubCalendar | null; /** What Google Calendar still has to do, if anything. */ status: string | null }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const [current, setCurrent] = useOptimistic<Choice>(calendar ?? "none");
  const send = (to: Choice) => {
    const form = new FormData();
    form.set("id", id);
    form.set("to", to);
    return publish(form);
  };
  const choose = (choice: (typeof CHOICES)[number]) => {
    const before = current;
    if (choice.to === before) return;
    start(async () => {
      setCurrent(choice.to);
      try {
        await send(choice.to);
        toast({ text: choice.done, undo: async () => { await send(before); router.refresh(); } });
      } catch {
        toast({ text: "That didn't work. Try again." });
      }
    });
  };
  return (
    <section role="group" aria-labelledby="sharing">
      <h3 id="sharing">Who can see it</h3>
      <div className="choices">
        {CHOICES.map((c) => (
          <button key={c.to} type="button" className="choice" aria-pressed={c.to === current} disabled={pending} onClick={() => choose(c)}>
            <span className="choice-mark" aria-hidden="true" />
            <span><strong>{c.name}</strong><span className="muted">{c.about}</span></span>
          </button>
        ))}
      </div>
      <p className="choice-status" role="status">{!pending && status}</p>
    </section>
  );
}
