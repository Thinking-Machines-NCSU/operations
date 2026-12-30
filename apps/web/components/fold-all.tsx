"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";

/** A list of <details> with one button that opens or closes all of them. */
export function FoldAll({ children }: { children: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = list.current!;
    const look = () => setOpen(el.querySelector("details[open]") !== null);
    // "toggle" doesn't bubble, so catch it on the way down.
    el.addEventListener("toggle", look, true);
    return () => el.removeEventListener("toggle", look, true);
  }, []);
  return (
    <>
      <button type="button" className="fold-all" onClick={() => list.current?.querySelectorAll("details").forEach((d) => { d.open = !open; })}>{open ? "Collapse all" : "Expand all"}</button>
      <div ref={list}>{children}</div>
    </>
  );
}
