import "server-only";
import type { ClubRole, Officer } from "@operations/core";
import { cookies } from "next/headers";
import { ROLE_LABELS } from "@/components/roles";
import { VIEW_AS } from "@/components/view-as-cookie";

/**
 * The role an admin is previewing the app as, if any. It only changes what's shown:
 * they are still themselves in everything they do, and everyone else's cookie is ignored.
 */
export async function viewingAs(officer: Officer): Promise<ClubRole | null> {
  if (!officer.isAdmin) return null;
  const role = (await cookies()).get(VIEW_AS)?.value;
  return role && Object.hasOwn(ROLE_LABELS, role) ? (role as ClubRole) : null;
}
