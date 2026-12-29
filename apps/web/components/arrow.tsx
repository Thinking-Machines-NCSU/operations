export const LEFT = "M15 5l-7 7 7 7", RIGHT = "M9 5l7 7-7 7", BACK = "M19 12H5M11 6l-6 6 6 6";

export const Arrow = ({ d }: { d: string }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
