"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/** The officer's initial, opening a small menu. Closes on Escape, a click elsewhere, or going to another page. */
export function AccountMenu({ name, children }: { name: string; children: ReactNode }) {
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
    <details className="account" ref={ref}>
      <summary aria-label={`Account: ${name}`}>{name.trim().charAt(0).toUpperCase() || "?"}</summary>
      <div className="account-menu"><div className="muted small">{name}</div>{children}</div>
    </details>
  );
}
