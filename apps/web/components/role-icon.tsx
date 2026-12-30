import type { ClubRole } from "@operations/core";

/** Drawn for the app. "anyone" is for a task with no role. */
const ICONS: Record<ClubRole | "anyone", string> = {
  president: "M4 18h16M4.5 14.5 3 6.500l5 3.200L12 4l4 5.7 5-3.2-1.5 8z",
  researcher: "M9 3h6M10 3v6.200L4.8 18a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.200V3M7.5 15h9",
  treasurer: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M15 9.300C14.5 8.3 13.4 7.8 12 7.800c-1.7 0-3 .8-3 2.1 0 2.9 6 1.3 6 4.2 0 1.3-1.3 2.1-3 2.1-1.4 0-2.5-.5-3-1.500M12 6v12",
  content_creator: "M4 20l1.2-4.800L16.5 3.900a1.9 1.9 0 0 1 2.7 0l.9.9a1.9 1.9 0 0 1 0 2.700L8.8 18.800zM14 6.500l3.5 3.5",
  marketing: "M3 10v4a1 1 0 0 0 1 1h3l10 4.500v-15L7 9H4a1 1 0 0 0-1 1zM7.5 15l1.2 5h2.600l-1-3.700M20.5 10v4",
  events: "M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6zM14.5 5v2.500M14.5 10.800v2.400M14.5 16.500V19",
  anyone: "M5.5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2.5 20c0-3.3 2.7-5.5 6.5-5.500s6.5 2.2 6.5 5.500M15.5 4.800a3.5 3.5 0 0 1 0 6.400M18 14.800c2.2.7 3.5 2.6 3.5 5.2",
};

export const RoleIcon = ({ role, size = 20 }: { role: ClubRole | null; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[role ?? "anyone"]} /></svg>
);
