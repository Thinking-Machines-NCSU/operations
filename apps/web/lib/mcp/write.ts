import "server-only";
import { captures, clubItems, meetings, type ClubItem } from "@operations/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { saveChange, saveNew, type Actor, type Tx } from "../activity";
import { getDb } from "../db";
import { citeSection } from "../drive/search";
import { removeSecrets } from "../private";
import { roomForRule, RULES_FULL, withHistory } from "../standing";
import type { AgentSession } from "./auth";
import { describeItem, docPart, itemByRef, NOTES_CHANNEL, ToolError, today } from "./read";

// What an officer's agent can change. The officer's own words are saved with each change, so it can always be traced.

type Fields = Partial<Pick<ClubItem, "title" | "notes" | "role" | "assignee" | "date" | "startTime" | "endTime" | "location" | "done" | "meetingId" | "standing">>;
export type Basis = { said: string; based_on?: string[] };

/** Club logins are never saved, even when an officer asks. */
export function noSecrets(...texts: (string | null | undefined)[]) {
  if (texts.some((t) => t && removeSecrets(t) !== t)) throw new ToolError("Not saved: that looks like it has a password, code, key or sign-in link in it. Those don't belong here. Leave that part out and try again.");
}

export const actor = (s: AgentSession): Extract<Actor, { kind: "officer" }> => ({ kind: "officer", id: s.officer.id, via: s.via });

/** Saved once per day, so one sentence that leads to three changes is one source. */
export async function saveWords(tx: Tx, s: AgentSession, said: string) {
  const ref = `note:${s.officer.id}:${today()}:${createHash("sha256").update(said).digest("hex").slice(0, 24)}`;
  const now = new Date();
  await tx.insert(captures).values({
    source: "manual", externalRef: ref, author: s.officer.name, authorDiscordId: s.officer.discordUserId, channelId: NOTES_CHANNEL, context: `Told ${s.via}`,
    text: said, status: "done", postedAt: now, processedAt: now,
  }).onConflictDoNothing();
  const [row] = await tx.select({ id: captures.id }).from(captures).where(and(eq(captures.source, "manual"), eq(captures.externalRef, ref)));
  return row!.id;
}

/** Turns msg_<id> and <doc id>#<part> into saved sources. */
async function cite(refs: string[] = []) {
  return Promise.all(refs.map(async (ref) => {
    if (!ref.startsWith("msg_")) return citeSection(await docPart(ref));
    const id = ref.slice(4);
    const [row] = /^[0-9a-f-]{36}$/.test(id) ? await getDb().select({ id: captures.id }).from(captures).where(eq(captures.id, id)) : [];
    if (!row) throw new ToolError(`There's no message ${ref}`);
    return row.id;
  }));
}

function checkTimes(i: Pick<Fields, "startTime" | "endTime">) {
  if (i.endTime && !i.startTime) throw new ToolError("An end time needs a start time.");
}

/** The meeting a task is for, from its ref. Null takes the task out of it. */
export async function meetingId(ref: string | null | undefined) {
  if (!ref) return ref as null | undefined;
  const event = await itemByRef(ref);
  const [meeting] = await getDb().select({ id: meetings.id }).from(meetings).where(eq(meetings.itemId, event.id));
  if (!meeting) throw new ToolError(`${ref} isn't a planned meeting. Use list_meetings.`);
  return meeting.id;
}

const PREFIX = { task: "t", event: "e", memory: "f" } as const;

export async function create(s: AgentSession, kind: ClubItem["kind"], { why, ...fields }: Fields & { title: string; /** What was tried before, for a standing rule. */ why?: string }, basis: Basis) {
  noSecrets(basis.said, fields.title, fields.notes, fields.location, why);
  if (fields.standing && !(await roomForRule(null))) throw new ToolError(RULES_FULL);
  if (why) fields.notes = withHistory(null, why, today());
  checkTimes(fields);
  const cited = await cite(basis.based_on);
  const item = await getDb().transaction(async (tx) => {
    // Refs are counted, so two agents adding at once take turns.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('club_items:ref'))`);
    const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(clubItems).where(and(isNull(clubItems.runId), eq(clubItems.kind, kind)));
    return saveNew(tx, actor(s), {
      ...fields, kind, ref: `${PREFIX[kind]}${count!.n + 1}`, calendar: kind === "event" ? "officers" : null, sourceIds: [...new Set([await saveWords(tx, s, basis.said), ...cited])],
    });
  });
  return `Added ${describeItem(item)}`;
}

/** Only what's given changes; null clears it. */
export async function update(s: AgentSession, ref: string, kind: ClubItem["kind"] | null, { why, ...fields }: Fields & { deletedAt?: Date; /** Added to a memory's history. */ why?: string }, basis: Basis) {
  noSecrets(basis.said, fields.title, fields.notes, fields.location, why);
  const { id } = await itemByRef(ref);
  const cited = await cite(basis.based_on);
  const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)) as typeof fields;
  if (!Object.keys(set).length) throw new ToolError("Nothing to change.");
  return getDb().transaction(async (tx) => {
    const [item] = await tx.select().from(clubItems).where(eq(clubItems.id, id)).for("update");
    if (!item || item.deletedAt) throw new ToolError(`${ref} was just deleted.`);
    if (kind && item.kind !== kind) throw new ToolError(`${ref} is a ${item.kind}, not a ${kind}.`);
    if (set.standing && !item.standing && !(await roomForRule(null))) throw new ToolError(RULES_FULL);
    if (why) set.notes = withHistory(item, why, today());
    // Without a start, an event lasts all day.
    if (set.startTime === null && set.endTime === undefined) set.endTime = null;
    checkTimes({ ...item, ...set });
    const sourceIds = [...new Set([...item.sourceIds, await saveWords(tx, s, basis.said), ...cited])];
    await saveChange(tx, actor(s), item, { ...set, ...(set.deletedAt ? { deletedById: s.officer.id } : {}), sourceIds });
    if (set.deletedAt) return `Deleted ${describeItem(item)}`;
    const now = { ...item, ...set };
    return `Changed. Now: ${describeItem(now)}${item.calendar === "members" ? "\nIt's on the members' calendar, so members will see the change." : ""}`;
  });
}
