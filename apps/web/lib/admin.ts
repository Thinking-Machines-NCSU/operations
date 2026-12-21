import "server-only";
import { notFound } from "next/navigation";
import { requireOfficer } from "./auth";

/** Admin-only pages and actions. Non-admin officers get a 404, as if the page didn't exist. */
export async function requireAdmin() {
  const officer = await requireOfficer();
  if (!officer.isAdmin) notFound();
  return officer;
}
