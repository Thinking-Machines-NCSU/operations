"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { clock, dateParts } from "../dates";
import { ItemLink, useItems, type Item } from "../items";
import { useToast } from "../toast";
import { ask, MeetingFailed } from "./data";
import { MeetingPanel } from "./panel";
import { StartPage } from "./start-page";

type Kind = "members" | "officers";
type About = Record<string, { kind: Kind; topic: string | null; lead: string | null; needed: number }>;

/** Starts a meeting that isn't on the calendar yet. */
function NewMeeting({ today }: { today: string }) {
  const { addPage, hrefFor, moveTo } = useItems();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("officers");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const toast = useToast();
  const start = async (form: FormData) => {
    setBusy(true);
    try {
      const { event } = await ask("", "POST", { kind, date: String(form.get("date")), ...(kind === "officers" ? { title: "Officer meeting" } : { topic: String(form.get("topic")).trim() || null }) });
      addPage(event.id);
      setOpen(false);
      moveTo(hrefFor(event.id, true));
      router.refresh();
    } catch (e) {
      toast({ text: e instanceof MeetingFailed ? e.failure.error : "That didn't work. Try again." });
    }
    setBusy(false);
  };
  if (!open) return <button type="button" onClick={() => setOpen(true)}>New meeting</button>;
  return (
    <form className="meetings-new" onSubmit={(e) => { e.preventDefault(); void start(new FormData(e.currentTarget)); }} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setOpen(false); } }}>
      <div className="meetings-kind" role="group" aria-label="Who it's for">
        {(["officers", "members"] as const).map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "officers" ? "Officers" : "Members"}</button>)}
      </div>
      {kind === "members" && <input type="text" name="topic" placeholder="Topic" aria-label="Topic" maxLength={200} />}
      <input autoFocus type="date" name="date" aria-label="Date" required defaultValue={today} />
      <button type="submit" className="primary" disabled={busy}>{busy ? "Starting…" : "Start"}</button>
      <button type="button" onClick={() => setOpen(false)}>Cancel</button>
      <p className="muted small">Adds it to this app only, not to Google Calendar.</p>
    </form>
  );
}

function Row({ event, about, today, shown }: { event: Item; about: About; today: string; shown: boolean }) {
  const { topic, lead, needed } = about[event.id] ?? { topic: null, lead: null, needed: 0 };
  const { weekday, number, month } = dateParts(event.date!), coming = event.date! >= today;
  // Meetings are often named after their topic.
  const facts = [topic && !event.title.includes(topic) ? topic : lead && `Led by ${lead}`, coming && event.startTime && clock(event.startTime), coming && needed > 0 && `${needed} still needed`].filter(Boolean);
  return (
    <li>
      <ItemLink item={event.id} id={`item-${event.id}`} className={`meet-row${shown ? " shown" : ""}${coming ? "" : " past"}`}>
        <span className="meeting-row-day"><span>{month}</span><strong>{number}</strong><span>{weekday}</span></span>
        <span><strong>{event.title}</strong><span className="muted">{facts.join(" · ")}</span></span>
      </ItemLink>
    </li>
  );
}

const WIDE = "(min-width: 900px)";
const watchWidth = (tell: () => void) => { const q = window.matchMedia(WIDE); q.addEventListener("change", tell); return () => q.removeEventListener("change", tell); };

/** Every meeting on the left, and the one that's open beside it. Phones show one or the other. */
export function Meetings({ about, today, children }: { about: About; today: string; children?: ReactNode }) {
  const { items, hasPage, meetingId } = useItems();
  const wide = useSyncExternalStore(watchWidth, () => window.matchMedia(WIDE).matches, () => false);
  const events = items.filter((i) => i.kind === "event" && i.date);
  const pages = events.filter((e) => hasPage(e.id));
  const coming = pages.filter((e) => e.date! >= today), without = events.filter((e) => !hasPage(e.id));
  // With room for both, there's always one open: the next one, or else the last.
  const shown = meetingId ?? (wide ? (coming[0] ?? pages.at(-1))?.id : undefined);
  useEffect(() => { window.scrollTo(0, 0); }, [meetingId]);
  const group = (kind: Kind, name: string) => {
    const own = pages.filter((e) => (about[e.id]?.kind ?? (e.calendar === "officers" ? "officers" : "members")) === kind);
    const ahead = own.filter((e) => e.date! >= today), past = own.filter((e) => e.date! < today).reverse();
    const rows = (some: Item[]) => <ul>{some.map((e) => <Row key={e.id} event={e} about={about} today={today} shown={e.id === shown} />)}</ul>;
    return (
      <section>
        <h2>{name}</h2>
        {ahead.length ? rows(ahead) : <p className="muted">None coming up.</p>}
        {past.length > 0 && <details open={past.some((e) => e.id === shown) || undefined}><summary>Past ({past.length})</summary>{rows(past)}</details>}
      </section>
    );
  };
  return (
    <main className={`meetings${meetingId ? " open" : ""}`}><div className="meet-split">
      <nav className="meet-list" aria-label="Meetings">
        <div className="meetings-head"><h1>Meetings</h1><NewMeeting today={today} /></div>
        {group("officers", "Officers")}
        {group("members", "Members")}
        {without.length > 0 && (
          <section>
            <h2>No page yet</h2>
            <ul>{without.map((e) => { const { month, number } = dateParts(e.date!); return <li key={e.id} className="meet-without"><span><strong>{e.title}</strong><span className="muted">{month} {number}</span></span><StartPage id={e.id} date={e.date!} calendar={e.calendar} /></li>; })}</ul>
          </section>
        )}
        {children}
      </nav>
      {shown ? <MeetingPanel key={shown} id={shown} today={today} beside /> : wide && <p className="muted meet-none">No meeting has a page yet. Start one from the list.</p>}
    </div></main>
  );
}
