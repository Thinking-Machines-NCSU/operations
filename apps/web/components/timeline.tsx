"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { markTimelineSeen } from "@/app/timeline-actions";
import { ItemLink } from "./items";
import clubLogo from "./agent.png";
import type { Face, TimelineLine, TimelineRow } from "./timeline-rows";

const SHOW = 10;
const REFRESH_MS = 60_000;

const Line = ({ line }: { line: TimelineLine }) => (
  <>
    {line.itemId ? <ItemLink item={line.itemId}>{line.text}</ItemLink> : line.href ? <Link href={line.href}>{line.text}</Link> : line.text}
    {line.detail && <span className="muted small tl-detail">{line.detail}</span>}
  </>
);

const initial = (name: string) => name.charAt(0).toUpperCase();

/** Whoever did it. An officer and their own agent overlap, like co-authors on GitHub. */
const Faces = ({ faces }: { faces: Face[] }) => (
  <span className="tl-faces" aria-hidden="true">
    {faces.map((f) => (
      <span key={f.kind} className={f.kind}>
        {f.kind === "google" ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h16v14H4zM4 11h16M8 3v4M16 3v4" /></svg>
        ) : f.kind === "club" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={clubLogo.src} alt="" width={20} height={20} />
        ) : f.kind === "officer" && f.picture ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={f.picture} alt="" width={20} height={20} referrerPolicy="no-referrer" />
        ) : initial(f.name)}
      </span>
    ))}
  </span>
);

/** What the agent and the officers did, newest first. `seenAt` is how far this officer had looked before; null if never. */
export function Timeline({ rows, seenAt }: { rows: TimelineRow[]; seenAt: string | null }) {
  const router = useRouter();
  const ref = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(SHOW);
  // Kept from when the page opened, so what's new stays marked while they read. On a first visit nothing already here is new.
  const [since] = useState(() => seenAt ?? rows[0]?.at ?? "");
  const isNew = (r: TimelineRow) => !r.byMe && r.at > since;
  const fresh = rows.filter(isNew).length;
  const newest = rows[0]?.at;

  // Looking at it counts as seen. On a phone it's further down, so wait until it's on screen.
  useEffect(() => {
    if (!newest || !ref.current) return;
    const watch = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      watch.disconnect();
      // If it fails, the same entries are just marked new again next time.
      markTimelineSeen(newest).catch(() => {});
    });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, [newest]);

  // Picks up what happens while the page is open, but not in a tab nobody is looking at.
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === "visible") router.refresh(); };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [router]);

  return (
    <section ref={ref} className="timeline">
      <h2>Timeline <span role="status">{fresh > 0 && <span className="fresh">{fresh} new</span>}</span></h2>
      {rows.length === 0 ? <p className="muted">Nothing yet. What the agent and officers do will show up here.</p> : (
        <ol>
          {rows.slice(0, shown).map((r) => (
            <li key={r.id}>
              <span className={`tl-dot${r.role ? ` role-${r.role}` : ""}`} aria-hidden="true" />
              <div className="tl-body">
                <Faces faces={r.faces} /><strong>{r.who}</strong>{" "}
                {r.summary ? (
                  <>
                    {r.summary}
                    <details><summary>Show them</summary><ul>{r.lines.map((l) => <li key={l.id}><Line line={l} /></li>)}</ul></details>
                  </>
                ) : <Line line={r.lines[0]!} />}
                <time dateTime={r.at} className={isNew(r) ? "new" : undefined}>{r.time}{isNew(r) && <span className="sr-only">, new</span>}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
      {rows.length > shown && <button type="button" onClick={() => setShown(shown + SHOW * 2)}>Show older</button>}
    </section>
  );
}
