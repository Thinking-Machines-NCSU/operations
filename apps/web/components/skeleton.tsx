import type { ReactNode } from "react";

/** A gray bar where text will be. Widths vary so a list doesn't look like a grid. */
export const Bar = ({ width, height = 14 }: { width: number | string; height?: number }) => <span className="bone" style={{ width, height }} />;

/** A page's shape while it loads. It uses the page's own layout classes, so nothing moves when the content arrives. */
export const Skeleton = ({ className, children }: { className?: string; children: ReactNode }) => (
  <main className={`skeleton${className ? ` ${className}` : ""}`} aria-busy="true">
    <span className="sr-only" role="status">Loading</span>
    {children}
  </main>
);

export const times = (n: number, each: (i: number) => ReactNode) => Array.from({ length: n }, (_, i) => each(i));
