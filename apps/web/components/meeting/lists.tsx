"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { clock, dateParts } from "../dates";
import { ItemLink, useItems, type Item } from "../items";
import { useToast } from "../toast";
import { ask, MeetingFailed } from "./data";
import { StartPage } from "./start-page";

type About = Record<string, { topic: string | null; lead: string | null; needed: number }>;

const Day = ({ date }: { date: string }) => {
  const { weekday, number, month } = dateParts(date);
  return <span className="meeting-row-day"><span>{weekday}</span><strong>{number}</strong><span>{month}</span></span>;
};

/** Starts a meeting that isn't on the calendar yet. */
function NewMeeting({ today }: { today: string }) {
  const { addPage, hrefFor, moveTo } = useItems();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const start = async (form: FormData) => {
    setBusy(true);
    try {
      const { event } = await ask("", "POST", { date: String(form.get("date")), topic: String(form.get("topic")).trim() || null });
      addPage(event.id);
      setOpen(false);
      moveTo(hrefFor(event.id));
      router.refresh();
    } catch (e) {
      toast({ text: e instanceof MeetingFailed ? e.failure.error : "That didn't work. Try again." });
    }
    setBusy(false);
  };
  if (!open) return <button type="button" onClick={() => setOpen(true)}>New meeting</button>;
  return (
    <form className="meetings-new" onSubmit={(e) => { e.preventDefault(); void start(new FormData(e.currentTarget)); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } }}>
      <input autoFocus type="text" name="topic" placeholder="Topic" aria-label="Topic" maxLength={200} />
      <input type="date" name="date" aria-label="Date" required defaultValue={today} />
      <button type="submit" className="primary" disabled={busy}>{busy ? "Starting…" : "Start"}</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      <p className="muted small">Adds it to this app only, not to Google Calendar.</p>
    </form>
  );
}

function Rows({ events, about, today }: { events: Item[]; about: About; today: string }) {
  return (
    <ul className="meeting-list">
      {events.map((e) => {
        const { topic, lead, needed } = about[e.id] ?? { topic: null, lead: null, needed: 0 };
        // Meetings are often named after their topic.
        const facts = [topic && !e.title.includes(topic) && topic, lead && `Led by ${lead}`, e.date! >= today && e.startTime && clock(e.startTime), e.date! >= today && e.location].filter(Boolean);
        return (
          <li key={e.id}>
            <ItemLink item={e.id} id={`item-${e.id}`} className="meeting-row">
              <Day date={e.date!} />
              <span><strong>{e.title}</strong><span className="muted">{facts.join(" · ")}</span></span>
              {e.date! >= today && <span className="meeting-row-state">{needed ? `${needed} still needed` : "Ready"}</span>}
            </ItemLink>
          </li>
        );
      })}
    </ul>
  );
}

export function MeetingLists({ about, today }: { about: About; today: string }) {
  const { items, hasPage } = useItems();
  const events = items.filter((i) => i.kind === "event" && i.date);
  const pages = events.filter((e) => hasPage(e.id));
  const coming = pages.filter((e) => e.date! >= today), past = pages.filter((e) => e.date! < today).reverse(), without = events.filter((e) => !hasPage(e.id));
  return (
    <>
      <div className="meetings-head"><h1>Meetings</h1><NewMeeting today={today} /></div>
      {!pages.length && <p className="muted">No meeting has a page yet. {without.length ? "Start one below, or add a new meeting." : "Add a new meeting to start one."}</p>}
      {coming.length > 0 && <section><h2>Coming up</h2><Rows events={coming} about={about} today={today} /></section>}
      {without.length > 0 && (
        <section>
          <h2>No page yet</h2>
          <ul className="meeting-list bare">
            {without.map((e) => (
              <li key={e.id} className="meeting-row"><Day date={e.date!} /><span><strong>{e.title}</strong><span className="muted">{[e.startTime && clock(e.startTime), e.location].filter(Boolean).join(" · ")}</span></span><StartPage id={e.id} date={e.date!} /></li>
            ))}
          </ul>
        </section>
      )}
      {past.length > 0 && <section><h2>Past</h2><Rows events={past} about={about} today={today} /></section>}
    </>
  );
}
