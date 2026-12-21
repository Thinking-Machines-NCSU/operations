import "server-only";
import { officers, type Officer } from "@operations/core";
import { and, eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "./db";
import { ALLOWED_EMAIL_DOMAIN } from "./env";
import { createSupabase } from "./supabase/server";

export type SignInError = "not_ncsu" | "not_officer" | "oauth" | "signed_out";

/** Why an email can't sign in, or null if it can. Shared by the OAuth callback and every page check. */
export async function checkEmail(email: string | undefined | null): Promise<{ officer: Officer } | { error: SignInError }> {
  const e = email?.trim().toLowerCase();
  if (!e || !e.endsWith(`@${ALLOWED_EMAIL_DOMAIN}`)) return { error: "not_ncsu" };
  const [officer] = await getDb()
    .select()
    .from(officers)
    .where(and(eq(sql`lower(${officers.email})`, e), eq(officers.active, true)))
    .limit(1);
  return officer ? { officer } : { error: "not_officer" };
}

/** The signed-in officer, or null. Verifies the session JWT and re-checks the allowlist on every request. */
export const getOfficer = cache(async (): Promise<Officer | null> => {
  const supabase = await createSupabase();
  const { data } = await supabase.auth.getClaims();
  const email = data?.claims?.email as string | undefined;
  if (!email) return null;
  const result = await checkEmail(email);
  return "officer" in result ? result.officer : null;
});

/** Use at the top of every page, Server Action and private route. */
export async function requireOfficer(): Promise<Officer> {
  const officer = await getOfficer();
  if (!officer) redirect("/auth/signout?error=not_officer");
  return officer;
}
