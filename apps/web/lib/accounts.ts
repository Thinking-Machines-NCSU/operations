import "server-only";
import { clubItems, officerAuthUsers, officers, replyDrafts, type Officer } from "@operations/core";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { VerifiedIdentity } from "./access";
import type { Tx } from "./activity";
import { getDb } from "./db";

// One officer, both sign-ins. Someone signed in who also signs in with the other provider in the same browser has shown
// both are theirs, so that sign-in joins their profile. If it already had a profile of its own, the two become one.

/** taken: they already have a different account of that kind. off: an admin turned one of the profiles off. */
export type ConnectResult = "connected" | "taken" | "off";

export async function connect(officerId: string, authUserId: string, id: VerifiedIdentity): Promise<ConnectResult> {
  const column = id.provider === "github" ? "githubUserId" : "discordUserId";
  return getDb().transaction(async (tx) => {
    const [found] = await tx.select({ id: officers.id }).from(officers).where(eq(officers[column], id.providerUserId));
    // Always in the same order, so two of these at once can't block each other.
    const held = await tx.select().from(officers).where(inArray(officers.id, [officerId, ...(found ? [found.id] : [])])).orderBy(officers.id).for("update");
    const me = held.find((o) => o.id === officerId), other = held.find((o) => o.id !== officerId);
    if (!me || held.some((o) => !o.active)) return "off";
    if (me[column] && me[column] !== id.providerUserId) return "taken";
    if (other && ((other.githubUserId && me.githubUserId && other.githubUserId !== me.githubUserId) || (other.discordUserId && me.discordUserId && other.discordUserId !== me.discordUserId))) return "taken";
    const officer = other ? await merge(tx, me, other) : me;
    const now = new Date();
    await tx.update(officers).set({ [column]: id.providerUserId, ...(id.provider === "github" ? { githubLogin: id.login ?? null } : {}), avatarUrl: officer.avatarUrl ?? id.avatarUrl, accessVerifiedAt: now, updatedAt: now }).where(eq(officers.id, officer.id));
    await tx.insert(officerAuthUsers).values({ authUserId, officerId: officer.id, provider: id.provider })
      .onConflictDoUpdate({ target: officerAuthUsers.authUserId, set: { officerId: officer.id, provider: id.provider } });
    return "connected";
  });
}

/** Keeps the older profile, and moves everything the newer one did to it. */
async function merge(tx: Tx, a: Officer, b: Officer): Promise<Officer> {
  const [keep, gone] = a.createdAt <= b.createdAt ? [a, b] : [b, a];
  // Asked from the database, so a table added later can't be forgotten: deleting a profile would quietly clear its credit.
  const links = await tx.execute<{ table: string; column: string }>(sql`
    select c.conrelid::regclass::text as "table", a.attname as "column" from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'officers'::regclass`);
  for (const l of links) await tx.execute(sql`update ${sql.raw(l.table)} set ${sql.identifier(l.column)} = ${keep.id} where ${sql.identifier(l.column)} = ${gone.id}`);
  await tx.update(replyDrafts).set({ clicks: sql`replace(${replyDrafts.clicks}::text, ${gone.id}, ${keep.id})::jsonb` }).where(sql`${replyDrafts.clicks}::text like ${`%${gone.id}%`}`);
  // Tasks go by name.
  if (gone.name !== keep.name) await tx.update(clubItems).set({ assignee: keep.name }).where(and(isNull(clubItems.runId), eq(clubItems.assignee, gone.name)));
  await tx.delete(officers).where(eq(officers.id, gone.id));
  const later = (x: Date | null, y: Date | null) => (x && y ? (x > y ? x : y) : x ?? y);
  const [officer] = await tx.update(officers).set({
    email: keep.email ?? gone.email, roles: [...new Set([...keep.roles, ...gone.roles])], isAdmin: keep.isAdmin || gone.isAdmin, avatarUrl: keep.avatarUrl ?? gone.avatarUrl,
    githubUserId: keep.githubUserId ?? gone.githubUserId, githubLogin: keep.githubLogin ?? gone.githubLogin, discordUserId: keep.discordUserId ?? gone.discordUserId,
    timelineSeenAt: later(keep.timelineSeenAt, gone.timelineSeenAt),
  }).where(eq(officers.id, keep.id)).returning();
  return officer!;
}
