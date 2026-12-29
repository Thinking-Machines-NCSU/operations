"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** The panel on the right. The page moves over for it; on small screens it covers the page. `from` is the id of the row that opened it. */
export function Sidebar({ label, onClose, from, children }: { label: string; onClose: () => void; from: string; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(onClose);
  useEffect(() => { closing.current = onClose; });
  useEffect(() => {
    const covers = window.matchMedia("(max-width: 999px)").matches;
    if (covers) closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) closing.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (covers) document.getElementById(from)?.focus({ preventScroll: true });
    };
  }, [from]);
  return (
    <aside className="sidebar" aria-label="Details">
      <div className="sidebar-top">
        <span className="muted">{label}</span>
        <button ref={closeRef} type="button" onClick={onClose} className="icon-button" aria-label="Close">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      {children}
    </aside>
  );
}
