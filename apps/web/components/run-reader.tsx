"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Card, Did, LookedUp, Row, Step, WakeupView } from "@/lib/run-view";

const date = (key: string, options: Intl.DateTimeFormatOptions) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...options });

const money = (cost?: number) => (cost === undefined ? "cost not reported" : cost >= 0.01 ? `$${cost.toFixed(2)}` : `$${Number(cost.toPrecision(2))}`);

/** The ref being looked at, and how to pick another. */
const Picked = createContext<{ ref: string | null; pick: (ref: string | null) => void; known: Map<string, Row>; cited: Set<string> }>({ ref: null, pick: () => {}, known: new Map(), cited: new Set() });

const doneIn = (w: WakeupView) => w.steps.flatMap((s) => s.did).filter((d) => !d.failed);
function Ref({ id }: { id: string }) {
  const { ref, pick, known } = useContext(Picked);
  if (!known.has(id)) return <span className="rr-ref unknown">{id}</span>;
  return <button type="button" className="rr-ref" aria-pressed={ref === id} title={known.get(id)!.text.slice(0, 160)} onClick={() => pick(ref === id ? null : id)}>{id}</button>;
}
const withRefs = (text: string) => text.split(/\b([mdtef]\d+)\b/).map((part, i) => (i % 2 ? <Ref key={i} id={part} /> : part));

function Rows({ rows, faint = false }: { rows: Row[]; /** Fade what was never cited. */ faint?: boolean }) {
  const { ref, cited } = useContext(Picked);
  return <ul className="rr-rows">{rows.map((r, i) => <li key={i} data-ref={r.ref ?? undefined} className={`${r.ref && r.ref === ref ? "picked" : ""} ${faint && !(r.ref && cited.has(r.ref)) ? "faint" : ""}`}>{r.ref ? <Ref id={r.ref} /> : <span />}<div>{r.label && <div className="muted small">{r.label}</div>}<div className="rr-text">{r.text}</div></div></li>)}</ul>;
}

const LONG = 700;
function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false), long = text.length > LONG + 200;
  // Stop at the end of a paragraph or sentence.
  const cut = Math.max(text.lastIndexOf("\n", LONG), text.lastIndexOf(". ", LONG) + 1, 300), shown = long && !open ? text.slice(0, cut) : text;
  return (
    <div className="rr-think">
      {shown.split(/\n{2,}/).map((p, i) => <p key={i}>{withRefs(p)}</p>)}
      {long && <button type="button" className="rr-more" onClick={() => setOpen(!open)}>{open ? "Show less" : `Keep reading (${Math.round((text.length - cut) / 5).toLocaleString()} more words)`}</button>}
    </div>
  );
}

function Lookup({ l }: { l: LookedUp }) {
  const body = l.rows.length > 0 || l.intro;
  const head = <><span className="rr-asked">{l.asked}</span> <span className={`rr-why ${l.verdict}`}>{l.why}</span></>;
  return body ? <details className="rr-look"><summary>{head}</summary>{l.intro && <p className="muted small rr-text">{l.intro}</p>}<Rows rows={l.rows} faint /></details> : <div className="rr-look">{head}</div>;
}

function Action({ d }: { d: Did }) {
  const value = (k: string) => d.args.find(([name]) => name === k)?.[1];
  const facts = [value("assignee"), value("role")?.replaceAll("_", " "), value("due date") && `due ${value("due date")}`, value("date"), value("to") && `to ${value("to")}`].filter(Boolean).join(" · ");
  return (
    <details className={d.failed ? "rr-did failed" : "rr-did"}>
      <summary><span className="rr-mark" aria-hidden>{d.failed ? "!" : "✓"}</span><div>{d.what}{d.title && <div className="rr-title">{d.title}</div>}{facts && <div className="muted small">{facts}</div>}</div></summary>
      <dl className="tool-args">{d.args.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{k === "sources" ? withRefs(v) : v}</dd></div>)}</dl>
    </details>
  );
}

const isBlank = (s: Step) => !s.thinking && !s.lookups.length && !s.did.length && !s.said && !s.error;
function StepBody({ s }: { s: Step }) {
  return (
    <>
      {s.thinking && <Thinking text={s.thinking} />}
      {s.lookups.length > 0 && <div className="rr-looks">{s.lookups.map((l, i) => <Lookup key={i} l={l} />)}</div>}
      {s.did.map((d, i) => <Action key={i} d={d} />)}
      {s.said && <p className="rr-said">{withRefs(s.said)}</p>}
      {s.error && <p className="error small">{s.error}</p>}
    </>
  );
}

function Head({ w }: { w: WakeupView }) {
  return <header className="rr-head"><h2>{w.where}</h2><span className="muted small">{w.time} · {w.steps.length} step{w.steps.length === 1 ? "" : "s"} · {money(w.cost)}</span></header>;
}
/** Keeps track of which ref is picked. On a phone its text shows at the bottom of the screen, since the sources are out of sight. */
function Scope({ w, children }: { w: WakeupView; children: ReactNode }) {
  const [ref, pick] = useState<string | null>(null);
  const known = useMemo(() => {
    const all = new Map<string, Row>();
    // The fullest text it was shown wins.
    for (const r of [...w.messages, ...w.cards.flatMap((c) => c.rows), ...w.steps.flatMap((s) => s.lookups.flatMap((l) => l.rows))]) if (r.ref && r.text.length >= (all.get(r.ref)?.text.length ?? 0)) all.set(r.ref, r);
    return all;
  }, [w]);
  const cited = useMemo(() => new Set(w.cited), [w]);
  useEffect(() => {
    if (!ref) return;
    const close = (e: KeyboardEvent) => { if (e.key === "Escape") pick(null); };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, [ref]);
  const row = ref ? known.get(ref) : undefined;
  return (
    <Picked value={{ ref, pick, known, cited }}>
      {children}
      {row && <div className="rr-peek" role="status"><div><span className="rr-ref on">{row.ref}</span> <span className="muted small">{row.label}</span><div className="rr-text">{row.text}</div></div><button type="button" aria-label="Close" onClick={() => pick(null)}>×</button></div>}
    </Picked>
  );
}

function Sources({ w }: { w: WakeupView }) {
  const { ref, cited } = useContext(Picked), box = useRef<HTMLDivElement>(null);
  const looked = w.steps.flatMap((s, i) => s.lookups.filter((l) => l.rows.length).map((l) => ({ name: `Step ${i + 1}: ${l.asked}`, rows: l.rows, text: l.intro })));
  useEffect(() => {
    if (!ref || !box.current) return;
    const row = [...box.current.querySelectorAll<HTMLElement>(`[data-ref="${ref}"]`)];
    const target = row.find((r) => r.closest("details")?.open !== false) ?? row[0], fold = target?.closest("details");
    if (fold) fold.open = true;
    // Only the column moves, not the page.
    if (target && box.current.scrollHeight > box.current.clientHeight) box.current.scrollTo({ top: box.current.scrollTop + target.getBoundingClientRect().top - box.current.getBoundingClientRect().top - 80, behavior: "smooth" });
  }, [ref]);
  const fold = (c: Card, open: boolean) => {
    const used = c.rows.filter((r) => r.ref && cited.has(r.ref)).length;
    return <details key={c.name} className="rr-source" open={open}><summary>{c.name}<span className={used ? "rr-used" : "muted"}>{used ? `${used} of ${c.rows.length} mentioned` : c.rows.length ? `${c.rows.length}, none mentioned` : ""}</span></summary>{c.text && <p className="rr-text small">{c.text}</p>}<Rows rows={c.rows} faint /></details>;
  };
  return <div className="rr-sources" ref={box}><h3>What it could see</h3>{w.messages.length > 0 && fold({ name: "New messages", rows: w.messages, text: "" }, true)}{looked.map((c, i) => <div key={i}>{fold(c, c.rows.some((r) => r.ref && cited.has(r.ref)))}</div>)}{w.cards.map((c) => fold(c, false))}</div>;
}
function Wakeups({ wakeups, w, go }: { wakeups: WakeupView[]; w: WakeupView; go: (key: string) => void }) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => { const el = strip.current, on = el?.querySelector<HTMLElement>("[aria-current]"); if (el && on) el.scrollLeft = on.offsetLeft - el.offsetLeft - el.clientWidth / 2 + on.offsetWidth / 2; }, [w.key]);
  return (
    <>
      <nav className="rr-strip" ref={strip} aria-label="Wakeups">{wakeups.map((x) => <button key={x.key} type="button" className={doneIn(x).length ? "" : "idle"} aria-current={x.key === w.key || undefined} onClick={() => go(x.key)}><span className="muted">{x.time}</span> {x.where}</button>)}</nav>
      <Scope key={w.key} w={w}><div className="rr-side"><Sources w={w} /><div className="rr-steps"><Head w={w} /><ol>{w.steps.filter((s) => !isBlank(s)).map((s, i) => <li key={i}><span className="rr-n">{i + 1}</span><div className="rr-story"><StepBody s={s} /></div></li>)}</ol></div></div></Scope>
    </>
  );
}

/** A run's step log, a day at a time: what the agent could see beside what it thought and did. */
export function RunReader({ days, day, follow, wakeups, children }: { days: string[]; day: string; /** Show the newest wakeup until another is picked. */ follow: boolean; wakeups: WakeupView[]; /** What the run made. */ children: ReactNode }) {
  const path = usePathname(), [at, setAt] = useState<string | null>(null), [made, setMade] = useState(false);
  const w = wakeups.find((x) => x.key === at) ?? (follow ? wakeups.at(-1) : wakeups.find((x) => doneIn(x).length) ?? wakeups[0]);
  return (
    <>
      <nav className="rr-days" aria-label="Days">
        {days.map((d) => <Link key={d} href={`${path}?day=${d}`} prefetch={false} scroll={false} aria-current={d === day && !made ? "page" : undefined} onClick={() => setMade(false)}>{date(d, { weekday: "short" })} {Number(d.slice(8))}</Link>)}
        <button type="button" aria-pressed={made} onClick={() => setMade(!made)}>What it made</button>
      </nav>
      {made ? <div className="rr-made">{children}</div> : w ? <Wakeups wakeups={wakeups} w={w} go={setAt} /> : <p className="muted">Bringing in messages…</p>}
    </>
  );
}
