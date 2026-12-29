"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/** A button in the top bar that opens a small card. Closes on Escape, a click elsewhere, or going to another page. */
export function Menu({ label, button, className = "", children }: { label: string; button: ReactNode; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => { if (ref.current) ref.current.open = false; }, [path]);
  useEffect(() => {
    const close = (e: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (e instanceof KeyboardEvent) {
        if (e.key !== "Escape") return;
        // Closing the menu is all this Escape does.
        e.preventDefault();
        menu.open = false;
      } else if (!menu.contains(e.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close, true); };
  }, []);
  return (
    <details className={`menu ${className}`} ref={ref}>
      <summary aria-label={label}>{button}</summary>
      <div className="menu-card">{children}</div>
    </details>
  );
}
