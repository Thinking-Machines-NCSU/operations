"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/** The panel on the right. The page moves over for it; on small screens it covers the page. `from` is the id of the row that opened it. */
export function Sidebar({ label, closeHref, from, children }: { label: string; closeHref: string; from: string; children: ReactNode }) {
  const router = useRouter();
  const closeRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const covers = window.matchMedia("(max-width: 999px)").matches;
    if (covers) closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) router.push(closeHref, { scroll: false });
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (covers) document.getElementById(from)?.focus({ preventScroll: true });
    };
  }, [router, closeHref, from]);
  return (
    <aside className="sidebar" aria-label="Details">
      <div className="sidebar-top">
        <span className="muted">{label}</span>
        <Link ref={closeRef} href={closeHref} scroll={false} className="icon-button" aria-label="Close">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </Link>
      </div>
      {children}
    </aside>
  );
}
