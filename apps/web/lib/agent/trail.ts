import "server-only";
import { driveFiles, driveSections, type Capture } from "@operations/core";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import type { DocHit } from "../drive/search";
import { repoOf } from "../github/digest";
import { visibleFiles } from "./lookup";

// Following a lead without searching: what came before and after something, and the club docs people link to.

const FILE_LINK = /https:\/\/(?:docs|drive)\.google\.com\/[^\s<>()[\]"|]*?(?:\/d\/|[?&]id=)([\w-]{20,})[^\s<>()[\]"|]*/g;
export const linkedFile = (text: string) => [...text.matchAll(FILE_LINK)][0]?.[1];

/** Things with the same trail belong together: one channel, one email thread, one repo or one Drive file. */
export function trailOf(c: Capture, threadId?: string) {
  if (c.source === "github") return `github ${repoOf(c)}`;
  // The link stays the same when a file is renamed.
  if (c.source === "google_drive") return `drive ${(c.url && linkedFile(c.url)) || (/Google Drive “(.+)”/.exec(c.context ?? "")?.[1] ?? c.id)}`;
  return `${c.channelId} ${threadId ?? ""}`;
}

/** Adds the doc's name after a link to one of the club's own files, so a bare link says what it is. */
export async function nameLinks(text: string, at: Date) {
  const ids = [...new Set([...text.matchAll(FILE_LINK)].map((m) => m[1]!))];
  if (!ids.length) return text;
  const files = new Map((await getDb().select({ id: driveFiles.id, name: driveFiles.name }).from(driveFiles).where(and(inArray(driveFiles.id, ids), visibleFiles(at)))).map((f) => [f.id, f.name]));
  return text.replace(FILE_LINK, (url: string, id: string) => {
    const name = files.get(id);
    files.delete(id); // Once is enough.
    return name ? `${url} [“${name}” in the club's Drive; read this link to open it]` : url;
  });
}

/** A club file's sections, as of `at`. */
export async function sectionsOf(fileId: string, at: Date): Promise<DocHit[]> {
  return getDb()
    .select({ file: driveFiles, section: { id: driveSections.id, fileId: driveSections.fileId, position: driveSections.position, heading: driveSections.heading, text: driveSections.text } })
    .from(driveSections).innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId))
    .where(and(eq(driveFiles.id, fileId), visibleFiles(at))).orderBy(asc(driveSections.position));
}
