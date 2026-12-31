import "server-only";
import { captures, driveFiles, driveSections, emails, type Capture } from "@operations/core";
import { and, asc, desc, eq, gt, isNotNull, isNull, lt, or, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { CLUB_CHANNELS } from "./discord";
import { currentText } from "./drive/versions";

export type SourceContext = {
  capture: Capture;
  /** The conversation around it, oldest first: the same Discord channel or email thread. Empty for docs and calendars. */
  before: Capture[];
  after: Capture[];
  /** For a quoted part of a doc: how that part reads now. Null if it's gone, or for anything else. */
  docNow: { name: string; url: string | null; heading: string; text: string } | null;
};

/** One source with what was said around it. Null if it doesn't exist. Everything in it is other people's text: show it as plain text. */
export async function captureWithContext(captureId: string, { before = 3, after = 3 } = {}): Promise<SourceContext | null> {
  if (!/^[0-9a-f-]{36}$/.test(captureId)) return null;
  const db = getDb();
  const [row] = await db.select({ capture: captures, threadId: emails.threadId }).from(captures).leftJoin(emails, eq(emails.captureId, captures.id)).where(eq(captures.id, captureId));
  if (!row) return null;
  const { capture, threadId } = row;
  const same = capture.source === "gmail" ? threadId && eq(emails.threadId, threadId) : capture.channelId && capture.channelId in CLUB_CHANNELS && eq(captures.channelId, capture.channelId);
  const at = capture.postedAt;
  const near = async (side: SQL | undefined, order: SQL[], count: number) =>
    !same || !at || count < 1 ? [] : (await db.select({ capture: captures }).from(captures).leftJoin(emails, eq(emails.captureId, captures.id))
      .where(and(same, eq(captures.source, capture.source), isNotNull(captures.postedAt), side)).orderBy(...order).limit(Math.min(count, 20))).map((r) => r.capture);
  const [earlier, later, docNow] = await Promise.all([
    near(at ? or(lt(captures.postedAt, at), and(eq(captures.postedAt, at), lt(captures.id, capture.id))) : undefined, [desc(captures.postedAt), desc(captures.id)], before),
    near(at ? or(gt(captures.postedAt, at), and(eq(captures.postedAt, at), gt(captures.id, capture.id))) : undefined, [asc(captures.postedAt), asc(captures.id)], after),
    quotedPart(capture),
  ]);
  return { capture, before: earlier.reverse(), after: later, docNow };
}

/** Quoted doc parts are saved as "section:<file>:<hash>", with the heading as their context (see citeSection). */
async function quotedPart(capture: Capture) {
  const fileId = capture.source === "google_drive" && capture.externalRef?.match(/^section:(.+):[0-9a-f]+$/)?.[1];
  if (!fileId) return null;
  const [now] = await getDb()
    .select({ name: driveFiles.name, url: driveFiles.url, heading: driveSections.heading, text: driveSections.text })
    .from(driveSections).innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId))
    .where(and(eq(driveFiles.id, fileId), isNull(driveFiles.removedAt), currentText, eq(driveSections.heading, capture.context ?? ""))).orderBy(asc(driveSections.position)).limit(1);
  return now ?? null;
}
