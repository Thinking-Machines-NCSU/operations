"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/** Swipes that start this close to the edge belong to the browser's own back gesture. */
const EDGE = 24;

/**
 * Escape, or a swipe to the right, goes back one step: closes the sidebar if it's open, else goes up a view.
 * After the view changes, keyboard focus moves to its heading if the link that was clicked is gone.
 */
export function GoBack({ up, close, place }: { up: string | null; /** Set while the sidebar is open. It handles Escape itself. */ close: string | null; place: string }) {
  const router = useRouter();
  const shown = useRef(place);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    if (document.activeElement === document.body) document.getElementById("calendar-title")?.focus({ preventScroll: true });
  }, [place]);
  useEffect(() => {
    let from: { x: number; y: number } | null = null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !close && up) router.push(up);
    };
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]!;
      from = e.touches.length === 1 && t.clientX > EDGE ? { x: t.clientX, y: t.clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0]!, start = from;
      from = null;
      if (!start || t.clientX - start.x < 80 || Math.abs(t.clientY - start.y) > 50 || window.getSelection()?.toString()) return;
      if (close) router.push(close, { scroll: false });
      else if (up) router.push(up);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchend", onEnd);
    };
  }, [router, up, close]);
  return null;
}
