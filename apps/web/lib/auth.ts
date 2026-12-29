import "server-only";
import { officerAuthUsers, officers, type Officer } from "@operations/core";
import { eq, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";
import { access, type VerifiedIdentity } from "./access";
import { getDb } from "./db";
import { createSupabase } from "./supabase/server";

/**
 * After a confirmed GitHub-team or Discord-role check: find or create the officer, record that this Supabase
 * user is them, and stamp the verification time. Returns null if an admin has deactivated the officer.
 */
export async function recordSignIn(authUserId: string, id: VerifiedIdentity): Promise<Officer | null> {
  const db = getDb();
  const idColumn = id.provider === "github" ? officers.githubUserId : officers.discordUserId;
  return db.transaction(async (tx) => {
    let [officer] = await tx.select().from(officers).where(eq(idColumn, id.providerUserId)).limit(1);
    // Same person signing in with the other provider: link by email when both report the same one.
    if (!officer && id.email) {
      [officer] = await tx.select().from(officers).where(eq(sql`lower(${officers.email})`, id.email.toLowerCase())).limit(1);
    }
    const providerFields =
      id.provider === "github"
        ? { githubUserId: id.providerUserId, githubLogin: id.login ?? null }
        : { discordUserId: id.providerUserId };
    const now = new Date();
    if (officer) {
      if (!officer.active) return null;
      [officer] = await tx
        .update(officers)
        .set({ ...providerFields, avatarUrl: id.avatarUrl ?? officer.avatarUrl, email: officer.email ?? id.email ?? null, accessVerifiedAt: now, updatedAt: now })
        .where(eq(officers.id, officer.id))
        .returning();
    } else {
      [officer] = await tx
        .insert(officers)
        .values({ name: id.name, email: id.email ?? null, avatarUrl: id.avatarUrl ?? null, ...providerFields, accessVerifiedAt: now })
        .returning();
    }
    if (!officer) throw new Error("officer upsert returned nothing");
    await tx
      .insert(officerAuthUsers)
      .values({ authUserId, officerId: officer.id, provider: id.provider })
      .onConflictDoUpdate({ target: officerAuthUsers.authUserId, set: { officerId: officer.id, provider: id.provider } });
    return officer;
  });
}

export type SessionState = { officer: Officer } | { officer: null; reason: "signed_out" | "not_officer" | "reverify" };

/** Verifies the session JWT, then looks up the officer by the verified user id. Cached per request. */
export const getSession = cache(async (): Promise<SessionState> => {
  const supabase = await createSupabase();
  const { data } = await supabase.auth.getClaims();
  // An officer's agent gets a token of its own (see lib/mcp). It never counts as being signed in to the app.
  if (!data?.claims?.sub || data.claims.client_id) return { officer: null, reason: "signed_out" };
  return officerFor(data.claims.sub);
});

/** The officer behind a verified Supabase user id, if they still have access. */
export async function officerFor(authUserId: string): Promise<SessionState> {
  const [row] = await getDb()
    .select({ officer: officers })
    .from(officerAuthUsers)
    .innerJoin(officers, eq(officers.id, officerAuthUsers.officerId))
    .where(eq(officerAuthUsers.authUserId, authUserId))
    .limit(1);
  if (!row || !row.officer.active) return { officer: null, reason: "not_officer" };
  const verified = row.officer.accessVerifiedAt?.getTime() ?? 0;
  if (Date.now() - verified > access.reverifyAfterMs) return { officer: null, reason: "reverify" };
  return { officer: row.officer };
}

export async function getOfficer(): Promise<Officer | null> {
  return (await getSession()).officer;
}

/** Use at the top of every page, Server Action and private route. */
export async function requireOfficer(): Promise<Officer> {
  const s = await getSession();
  if (s.officer) return s.officer;
  redirect(s.reason === "signed_out" ? "/login" : `/auth/signout?error=${s.reason}`);
}
