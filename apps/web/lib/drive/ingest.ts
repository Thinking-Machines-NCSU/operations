import "server-only";
import { captures, driveEvents, driveFiles, driveSections, syncState, type DriveFile, type OpsDb } from "@operations/core";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, max, min, notInArray, sql } from "drizzle-orm";
import { getDb } from "../db";
import { describeChanges, isPrivate, splitSections, type Section } from "./text";
import { currentText } from "./versions";

// Handles what the Apps Script in integrations/drive-sync sends. The script keeps no state: it asks `hello`
// where to start, reports files and activity, and is told which files' text to send.

export const DRIVE_CHANNEL = "drive";
const STATE_KEY = "drive";
/** Google can log activity a little late, so each check re-reads this much. Events are saved once regardless. */
const OVERLAP_MS = 10 * 60_000;
const WALK_EVERY_MS = 24 * 3_600_000;
/** The agent hears about changes once the whole folder has been left alone this long, as one update... */
const QUIET_MS = 30 * 60_000;
/** ...or this long after the first change, if people are still working. */
const MAX_WAIT_MS = 2 * 3_600_000;
const TEXTS_PER_CHECK = 25;

/** Types the script can send as text. */
const TEXT_TYPES = [
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.presentation",
  "application/vnd.google-apps.spreadsheet",
  "text/plain",
  "text/markdown",
  "text/csv",
];
const FOLDER = "application/vnd.google-apps.folder";

type Meta = { startedAt: string; walkedAt?: string };
type FileIn = {
  id: string; name: string; mimeType: string; path?: string; url?: string; owner?: string;
  lastModifiedBy?: string; createdTime: string; modifiedTime: string;
};
type EventIn = { action: string; fileId?: string; title?: string; mimeType?: string; actorId?: string; detail?: string; at: string };
type CommentIn = { id: string; fileId: string; author?: string; text: string; at: string };
type Tx = Parameters<Parameters<OpsDb["transaction"]>[0]>[0];

export class BadPayload extends Error {}

// --- Reading untrusted JSON --------------------------------------------------------------------

export const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new BadPayload("expected an object");
  return v as Record<string, unknown>;
};
export const list = (v: unknown) => {
  if (!Array.isArray(v)) throw new BadPayload("expected a list");
  return v.map(obj);
};
export function need(o: Record<string, unknown>, k: string, max = 500) {
  const v = o[k];
  if (typeof v !== "string" || !v) throw new BadPayload(`${k} is required`);
  return v.slice(0, max);
}
export const opt = (o: Record<string, unknown>, k: string, max = 500) => (typeof o[k] === "string" && o[k] ? (o[k] as string).slice(0, max) : undefined);
export function time(o: Record<string, unknown>, k: string) {
  const v = need(o, k);
  if (Number.isNaN(Date.parse(v))) throw new BadPayload(`${k} is not a time`);
  return new Date(v).toISOString();
}

const readEvents = (p: Record<string, unknown>): EventIn[] => list(p.events).map((e) => ({
  action: need(e, "action", 40), fileId: opt(e, "fileId"), title: opt(e, "title"), mimeType: opt(e, "mimeType"),
  actorId: opt(e, "actorId"), detail: opt(e, "detail", 1000), at: time(e, "at"),
}));
const readComments = (p: Record<string, unknown>): CommentIn[] =>
  list(p.comments).map((c) => ({ id: need(c, "id"), fileId: need(c, "fileId"), author: opt(c, "author"), text: need(c, "text", 3000), at: time(c, "at") }));

export async function handleDrive(payload: unknown): Promise<object> {
  const p = obj(payload);
  switch (p.type) {
    case "hello":
      return hello();
    case "files":
      return saveFiles(
        list(p.files).map((f) => ({
          id: need(f, "id"), name: need(f, "name"), mimeType: need(f, "mimeType"), path: typeof f.path === "string" ? f.path.slice(0, 1000) : undefined,
          url: opt(f, "url", 1000), owner: opt(f, "owner"), lastModifiedBy: opt(f, "lastModifiedBy"),
          createdTime: time(f, "createdTime"), modifiedTime: time(f, "modifiedTime"),
        })),
        p.complete === true,
      );
    case "activity":
      return saveActivity(
        readEvents(p),
        readComments(p),
        time(p, "until"),
      );
    case "text": {
      const fileId = need(p, "fileId");
      const error = opt(p, "error");
      if (error) return saveTextError(fileId, error, time(p, "modifiedTime"));
      if (typeof p.text !== "string") throw new BadPayload("text is required");
      return saveText(fileId, p.text, time(p, "modifiedTime"));
    }
    case "history":
      return savedVersions();
    case "version":
      if (typeof p.text !== "string") throw new BadPayload("text is required");
      return saveVersion(need(p, "fileId"), p.text, new Date(time(p, "at")), opt(p, "by") ?? null);
    case "past":
      return savePast(readEvents(p), readComments(p));
    default:
      throw new BadPayload("unknown type");
  }
}

// --- State -------------------------------------------------------------------------------------

async function state() {
  const [row] = await getDb().select().from(syncState).where(eq(syncState.key, STATE_KEY));
  return { cursor: row?.cursor ?? null, meta: (row?.meta ?? null) as Meta | null };
}

async function hello() {
  const now = new Date();
  // The first contact marks the start: files already in the folder are background, not news.
  await getDb()
    .insert(syncState)
    .values({ key: STATE_KEY, cursor: now.toISOString(), meta: { startedAt: now.toISOString() } satisfies Meta })
    .onConflictDoNothing();
  const { cursor, meta } = await state();
  return {
    since: new Date(Date.parse(cursor!) - OVERLAP_MS).toISOString(),
    walk: !meta?.walkedAt || now.getTime() - Date.parse(meta.walkedAt) > WALK_EVERY_MS,
  };
}

// --- Files -------------------------------------------------------------------------------------

async function saveFiles(files: FileIn[], complete: boolean) {
  const db = getDb();
  const now = new Date();
  const unique = [...new Map(files.map((f) => [f.id, f])).values()].filter((f) => f.mimeType !== FOLDER);
  await db.transaction(async (tx) => {
    for (let i = 0; i < unique.length; i += 200) {
      await tx
        .insert(driveFiles)
        .values(unique.slice(i, i + 200).map((f) => ({
          ...f, createdTime: new Date(f.createdTime), modifiedTime: new Date(f.modifiedTime),
          staleSince: TEXT_TYPES.includes(f.mimeType) ? new Date(f.modifiedTime) : null,
        })))
        .onConflictDoUpdate({
          target: driveFiles.id,
          set: {
            name: sql`excluded.name`,
            mimeType: sql`excluded.mime_type`,
            // Only a full listing knows each file's folder.
            path: complete ? sql`excluded.path` : sql`${driveFiles.path}`,
            url: sql`excluded.url`,
            owner: sql`excluded.owner`,
            lastModifiedBy: sql`excluded.last_modified_by`,
            modifiedTime: sql`excluded.modified_time`,
            // Keep the time of the first change we haven't copied yet.
            staleSince: sql`case when excluded.stale_since is null then null
              when ${driveFiles.textVersion} is null or excluded.modified_time > ${driveFiles.textVersion}
              then coalesce(${driveFiles.staleSince}, excluded.modified_time) else null end`,
            removedAt: null,
            updatedAt: now,
          },
        });
    }
    if (complete) {
      const ids = unique.map((f) => f.id);
      // An empty listing is more likely a permissions problem than an emptied folder.
      if (ids.length) await tx.update(driveFiles).set({ removedAt: now, updatedAt: now }).where(and(isNull(driveFiles.removedAt), notInArray(driveFiles.id, ids)));
      await tx.update(syncState).set({ meta: sql`${syncState.meta} || ${JSON.stringify({ walkedAt: now.toISOString() })}::jsonb` }).where(eq(syncState.key, STATE_KEY));
    }
  });
  return { ok: true, files: unique.length };
}

// --- Activity ----------------------------------------------------------------------------------

/** Actions worth telling the agent about. Edits arrive as text changes; sharing and settings are only logged. */
const NEWS: Record<string, string> = { create: "added", rename: "renamed", move: "moved", delete: "deleted", restore: "restored" };

const stamp = (d: Date) =>
  d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Saves news for the agent. postedAt is when the agent hears it, so everything in one update has about the same time;
 * null means it's being held until the folder is quiet. When it happened is part of the context.
 */
async function addCapture(tx: Tx, c: { ref: string; author: string | null; context: string; text: string; url: string | null; at: Date; postedAt: Date | null }) {
  await tx
    .insert(captures)
    .values({ source: "google_drive", externalRef: c.ref, author: c.author, channelId: DRIVE_CHANNEL, context: `${c.context}, ${stamp(c.at)}`, text: c.text, url: c.url, postedAt: c.postedAt })
    .onConflictDoNothing();
}

const keyOf = (e: EventIn) => [e.at, e.action, e.fileId ?? e.title ?? "", e.detail ?? ""].join("|");

async function announce(tx: Tx, e: EventIn, key: string, file: DriveFile | undefined, actor: string | null | undefined, postedAt: Date | null) {
  const verb = NEWS[e.action];
  const mime = file?.mimeType ?? e.mimeType ?? "";
  // A new doc is announced with its text instead.
  if (!verb || mime === FOLDER || (e.action === "create" && TEXT_TYPES.includes(mime))) return;
  const name = file?.name ?? e.title ?? "a file";
  await addCapture(tx, {
    ref: `event:${key}`, author: actor ?? null, context: `Google Drive “${name}”`, url: file?.url ?? null, at: new Date(e.at), postedAt,
    text: `File ${verb}: ${e.title ?? name}${e.detail ? ` (${e.detail})` : ""}${file?.path ? ` in ${file.path}` : ""}`,
  });
}

const addComment = (tx: Tx, c: CommentIn, file: DriveFile | undefined, postedAt: Date | null) => addCapture(tx, {
  ref: `comment:${c.id}`, author: c.author ?? null, context: `Comment in Google Drive “${file?.name ?? "a file"}”`, url: file?.url ?? null, at: new Date(c.at), postedAt, text: c.text,
});

async function saveActivity(events: EventIn[], comments: CommentIn[], until: string) {
  const { meta } = await state();
  const startedAt = Date.parse(meta?.startedAt ?? until);
  await getDb().transaction(async (tx) => {
    const files = new Map((await tx.select().from(driveFiles)).map((f) => [f.id, f]));
    for (const e of events) {
      const file = e.fileId ? files.get(e.fileId) : undefined;
      // Google only gives an id for who did it. The file itself names its owner and last editor.
      const actor = e.actorId === "me" ? "Club account" : e.action === "create" ? file?.owner : e.action === "edit" ? file?.lastModifiedBy : undefined;
      const key = keyOf(e);
      const [saved] = await tx
        .insert(driveEvents)
        .values({ key, action: e.action, fileId: e.fileId, title: e.title, actor, detail: e.detail, at: new Date(e.at) })
        .onConflictDoNothing()
        .returning({ key: driveEvents.key });
      const at = Date.parse(e.at);
      if (!saved || at < startedAt) continue;
      await announce(tx, e, key, file, actor, null);
    }
    for (const c of comments) {
      if (Date.parse(c.at) < startedAt || isPrivate(c.text)) continue;
      await addComment(tx, c, files.get(c.fileId), null);
    }
    await tx.update(syncState).set({ cursor: until, lastRunAt: new Date() }).where(eq(syncState.key, STATE_KEY));
  });

  const ready = await folderIsReady(new Date(startedAt));
  if (ready) await getDb().update(captures).set({ postedAt: new Date() }).where(held);
  const wanted = await getDb()
    .select({ id: driveFiles.id, mimeType: driveFiles.mimeType })
    .from(driveFiles)
    .where(and(waiting, ready ? undefined : background(new Date(startedAt))))
    .orderBy(asc(driveFiles.staleSince))
    .limit(TEXTS_PER_CHECK);
  return { ok: true, needText: wanted };
}

const held = and(eq(captures.source, "google_drive"), eq(captures.channelId, DRIVE_CHANNEL), isNull(captures.postedAt));
const waiting = and(isNotNull(driveFiles.staleSince), isNull(driveFiles.removedAt));
/** Files from before we started watching. Their first copy isn't news, so it doesn't wait. */
const background = (startedAt: Date) => and(isNull(driveFiles.textVersion), sql`${driveFiles.createdTime} < ${startedAt.toISOString()}::timestamptz`);

/** Whether changes are waiting and it's time to pass them on: nobody has touched the folder lately, or it's been too long. */
async function folderIsReady(startedAt: Date) {
  const db = getDb();
  const [files] = await db
    .select({ first: min(driveFiles.staleSince), last: max(driveFiles.modifiedTime) })
    .from(driveFiles)
    .where(and(waiting, sql`not (${background(startedAt)})`));
  const [news] = await db.select({ first: min(captures.createdAt) }).from(captures).where(held);
  const first = Math.min(...[files?.first, news?.first].flatMap((d) => (d ? [d.getTime()] : [])));
  if (first === Infinity) return false;
  const [activity] = await db
    .select({ last: max(driveEvents.at) })
    .from(driveEvents)
    .where(inArray(driveEvents.action, ["edit", "comment", ...Object.keys(NEWS)]));
  const last = Math.max(files?.last?.getTime() ?? 0, activity?.last?.getTime() ?? 0);
  return Date.now() - last >= QUIET_MS || Date.now() - first >= MAX_WAIT_MS;
}

// --- Text --------------------------------------------------------------------------------------

const sameText = (a: Section[], b: Section[]) => a.length === b.length && a.every((s, i) => s.heading === b[i]!.heading && s.text === b[i]!.text);

/** Done with this version, unless the file changed again while its text was being copied. */
const synced = (version: Date) => ({
  textVersion: version,
  staleSince: sql`case when ${driveFiles.modifiedTime} > ${version.toISOString()}::timestamptz then ${driveFiles.modifiedTime} else null end`,
  updatedAt: new Date(),
});

async function saveTextError(fileId: string, error: string, modifiedTime: string) {
  await getDb().update(driveFiles).set({ ...synced(new Date(modifiedTime)), textError: error }).where(eq(driveFiles.id, fileId));
  return { ok: true };
}

async function saveText(fileId: string, text: string, modifiedTime: string) {
  const version = new Date(modifiedTime);
  const { meta } = await state();
  return getDb().transaction(async (tx) => {
    const [file] = await tx.select().from(driveFiles).where(eq(driveFiles.id, fileId)).for("update");
    if (!file) throw new BadPayload("unknown file");
    const after = splitSections(text, file.mimeType === "application/vnd.google-apps.presentation");
    if (file.textVersion && file.textVersion > version) return { ok: true, sections: 0 };
    const before = await tx.select().from(driveSections).where(and(eq(driveSections.fileId, fileId), currentText)).orderBy(asc(driveSections.position));
    // Moving or renaming a file counts as a change too. The text is only kept again if it's different.
    if (!sameText(before, after)) {
      await tx.delete(driveSections).where(and(eq(driveSections.fileId, fileId), currentText, gte(driveSections.since, version)));
      await tx.update(driveSections).set({ until: version }).where(and(eq(driveSections.fileId, fileId), currentText));
      if (after.length) await tx.insert(driveSections).values(after.map((s, position) => ({ fileId, position, since: version, ...s })));
    }
    await tx.update(driveFiles).set({ ...synced(version), textError: null }).where(eq(driveFiles.id, fileId));

    const isNew = !file.textVersion;
    // The first copy of a file that was here before we started watching isn't news.
    if (isNew && file.createdTime.getTime() < Date.parse(meta?.startedAt ?? modifiedTime)) return { ok: true, sections: after.length };
    const changes = describeChanges(before, after);
    if (changes) {
      await addCapture(tx, {
        ref: `edit:${fileId}:${version.toISOString()}`, author: file.lastModifiedBy, context: `Google Drive “${file.name}”`, url: file.url, at: version, postedAt: new Date(),
        text: `${isNew ? "New doc" : "Doc edited"}:\n${changes}`,
      });
    }
    return { ok: true, sections: after.length };
  });
}

// --- The past ----------------------------------------------------------------------------------
// Older versions, comments and moves, brought in once so a replay sees each doc as it was that day.

/** Which replaced versions are here already, by file, so the script can pick up where it stopped. */
async function savedVersions() {
  const rows = await getDb().selectDistinct({ fileId: driveSections.fileId, since: driveSections.since }).from(driveSections).where(isNotNull(driveSections.until));
  const files: Record<string, string[]> = {};
  for (const r of rows) (files[r.fileId] ??= []).push(r.since.toISOString());
  return { ok: true, files };
}

/** One old version. The script sends a file's versions oldest first, so each can be compared with the one before. */
async function saveVersion(fileId: string, text: string, at: Date, by: string | null) {
  const { meta } = await state();
  return getDb().transaction(async (tx) => {
    const [file] = await tx.select().from(driveFiles).where(eq(driveFiles.id, fileId)).for("update");
    if (!file) throw new BadPayload("unknown file");
    const mine = eq(driveSections.fileId, fileId), old = isNotNull(driveSections.until);
    const [current] = await tx.select({ since: driveSections.since }).from(driveSections).where(and(mine, currentText)).limit(1);
    const latest = current?.since ?? file.textVersion;
    // The regular check hasn't got to this file yet, or the version is newer than its copy. It handles both.
    if (!latest || at.getTime() - latest.getTime() > 1000) return { ok: true, saved: false };
    const after = splitSections(text, file.mimeType === "application/vnd.google-apps.presentation");
    const [last] = await tx.select({ since: driveSections.since }).from(driveSections).where(and(mine, lt(driveSections.since, at))).orderBy(desc(driveSections.since)).limit(1);
    const before = last ? await tx.select().from(driveSections).where(and(mine, eq(driveSections.since, last.since))).orderBy(asc(driveSections.position)) : [];
    if (latest.getTime() - at.getTime() <= 1000) {
      // It's the one we already have as current.
      await tx.update(driveSections).set({ since: at }).where(and(mine, currentText));
    } else {
      await tx.delete(driveSections).where(and(mine, old, eq(driveSections.since, at)));
      const [next] = await tx.select({ since: min(driveSections.since) }).from(driveSections).where(and(mine, gt(driveSections.since, at)));
      if (after.length) await tx.insert(driveSections).values(after.map((s, position) => ({ fileId, position, since: at, until: next?.since ?? latest, ...s })));
    }
    await tx.update(driveSections).set({ until: at }).where(and(mine, old, lt(driveSections.since, at), gt(driveSections.until, at)));

    // Changes made while we were watching were told as they happened.
    const changes = at.getTime() < Date.parse(meta?.startedAt ?? "") ? describeChanges(before, after) : null;
    if (changes) {
      const isNew = !last && at.getTime() - file.createdTime.getTime() < 24 * 3_600_000;
      await addCapture(tx, {
        ref: `edit:${fileId}:${at.toISOString()}`, author: by, context: `Google Drive “${file.name}”`, url: file.url, at, postedAt: at,
        text: `${isNew ? "New doc" : last ? "Doc edited" : "Doc, in its oldest saved version"}:\n${changes}`,
      });
    }
    return { ok: true, saved: true };
  });
}

/** Comments, moves, renames and deletions from before we started watching. */
async function savePast(events: EventIn[], comments: CommentIn[]) {
  const { meta } = await state();
  const isPast = (x: { at: string }) => Date.parse(x.at) < Date.parse(meta?.startedAt ?? "");
  await getDb().transaction(async (tx) => {
    const files = new Map((await tx.select().from(driveFiles)).map((f) => [f.id, f]));
    for (const e of events.filter(isPast)) {
      const file = e.fileId ? files.get(e.fileId) : undefined;
      await announce(tx, e, keyOf(e), file, e.actorId === "me" ? "Club account" : e.action === "create" ? file?.owner : undefined, new Date(e.at));
    }
    for (const c of comments.filter(isPast)) if (!isPrivate(c.text)) await addComment(tx, c, files.get(c.fileId), new Date(c.at));
  });
  return { ok: true };
}
