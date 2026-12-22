import "server-only";
import { captures, driveFiles, driveSections, type DriveFile, type DriveSection } from "@operations/core";
import { and, asc, desc, eq, ilike, isNull, lte, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb } from "../db";
import { parseMonthDay, parseSchedule, resolveDate } from "./schedule";

export type DocHit = { file: DriveFile; section: Omit<DriveSection, "search"> };

const sectionColumns = {
  id: driveSections.id, fileId: driveSections.fileId, position: driveSections.position, heading: driveSections.heading, text: driveSections.text,
};
/** Files that existed at `at`, so a replay of October can't read a doc started in December. Their text is today's. */
const visibleAt = (at: Date) => and(isNull(driveFiles.removedAt), lte(driveFiles.createdTime, at));

export async function hasDocs() {
  const [row] = await getDb().select({ id: driveSections.id }).from(driveSections).limit(1);
  return Boolean(row);
}

/** Sections matching any of the words, best first. */
export async function searchDocs(query: string, at: Date, limit = 5): Promise<(DocHit & { snippet: string })[]> {
  const q = sql`replace(plainto_tsquery('english', ${query})::text, '&', '|')::tsquery`;
  return getDb()
    .select({
      file: driveFiles,
      section: sectionColumns,
      snippet: sql<string>`ts_headline('english', ${driveSections.text}, ${q}, 'MaxWords=45, MinWords=20, MaxFragments=2, StartSel="", StopSel=""')`,
    })
    .from(driveSections)
    .innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId))
    .where(and(visibleAt(at), sql`${driveSections.search} @@ ${q}`))
    .orderBy(desc(sql`ts_rank_cd(${driveSections.search}, ${q}, 1)`), desc(driveFiles.modifiedTime))
    .limit(limit);
}

export type ScheduledMeeting = { date: string; topic: string; schedule: DocHit; plan?: DocHit };

/** Meeting dates from every "Schedule" table in the club docs, each with its week-by-week plan section if there is one. */
export async function meetingSchedule(at: Date): Promise<ScheduledMeeting[]> {
  const rows = await getDb()
    .select({ file: driveFiles, section: sectionColumns })
    .from(driveSections)
    .innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId))
    .where(and(visibleAt(at), ilike(driveSections.heading, "%schedule%")))
    .orderBy(desc(driveFiles.modifiedTime), asc(driveSections.position));
  const byDate = new Map<string, ScheduledMeeting>();
  const plans = new Map<string, Map<string, DocHit>>();
  for (const hit of rows) {
    for (const e of parseSchedule(hit.section, hit.file)) {
      if (byDate.has(e.date)) continue;
      if (!plans.has(hit.file.id)) plans.set(hit.file.id, await plansByDate(hit.file));
      byDate.set(e.date, { ...e, schedule: hit, plan: plans.get(hit.file.id)!.get(e.date) });
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Sections titled with a date, like "Week 6 (10/13)". */
async function plansByDate(file: DriveFile) {
  const sections = await getDb().select(sectionColumns).from(driveSections).where(eq(driveSections.fileId, file.id)).orderBy(asc(driveSections.position));
  const out = new Map<string, DocHit>();
  for (const section of sections) {
    const d = parseMonthDay(section.heading.split(" > ").at(-1)!);
    const date = d && resolveDate(d, file);
    if (date && !out.has(date)) out.set(date, { file, section });
  }
  return out;
}

/** Saves the section as it reads now, so an item based on it keeps its source after the doc changes. Returns the capture id. */
export async function citeSection({ file, section }: DocHit): Promise<string> {
  const hash = createHash("sha256").update(`${section.heading}\n${section.text}`).digest("hex").slice(0, 16);
  const [row] = await getDb()
    .insert(captures)
    .values({
      source: "google_drive", externalRef: `section:${file.id}:${hash}`, author: file.name, context: section.heading || "Google Drive",
      text: section.text, url: file.url, status: "done", postedAt: file.modifiedTime,
    })
    .onConflictDoUpdate({ target: [captures.source, captures.externalRef], set: { url: file.url } })
    .returning({ id: captures.id });
  return row!.id;
}
