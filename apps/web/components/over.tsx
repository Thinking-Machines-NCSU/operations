"use client";
import { useEffect, useRef, type ReactNode } from "react";

/** A page that slides in over the rest of the app. `from` is the id of the row that opened it. */
export function Over({ label, from, status, onClose, children }: { label: string; from: string; status?: ReactNode; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const closing = useRef(onClose);
  useEffect(() => { closing.current = onClose; });
  // Everything behind it is out of reach while it's open, apart from messages with an undo.
  useEffect(() => {
    const behind = [...document.querySelectorAll<HTMLElement>("main, .site-header, .chat")];
    behind.forEach((el) => { el.inert = true; });
    document.documentElement.classList.add("reading");
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) closing.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      behind.forEach((el) => { el.inert = false; });
      document.documentElement.classList.remove("reading");
      document.getElementById(from)?.focus({ preventScroll: true });
    };
  }, [from]);
  return (
    <>
      <div className="mp-shade" onClick={onClose} />
      <aside className="mp mp-over" role="dialog" aria-modal="true" aria-label={label}>
        <div className="mp-top">
          <button ref={closeRef} type="button" onClick={onClose} className="icon-button" aria-label="Close">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
          {status}
        </div>
        {children}
      </aside>
    </>
  );
}
