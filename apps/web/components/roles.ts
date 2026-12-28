import type { ClubRole } from "@operations/core";

/** Role names as shown in the app. Each role also has a color: see .role-* in globals.css. */
export const ROLE_LABELS: Record<ClubRole, string> = {
  president: "President",
  researcher: "Research",
  treasurer: "Treasurer",
  content_creator: "Content",
  marketing: "Marketing",
  events: "Events",
};
