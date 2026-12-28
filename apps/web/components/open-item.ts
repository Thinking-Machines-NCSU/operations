import { clubItems, type ClubItem } from "@operations/core";
import { and, eq, isNull, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { captureWithContext, type SourceContext } from "@/lib/sources";

/** The task or event a sidebar link names. It may be done, or outside the days the page shows. */
export async function findItem(id: string | undefined): Promise<ClubItem | undefined> {
  if (!id || !/^[0-9a-f-]{36}$/.test(id)) return undefined;
  const [item] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.id, id), isNull(clubItems.runId), isNull(clubItems.deletedAt), ne(clubItems.kind, "memory")));
  return item;
}

/** What it came from, oldest first, each with the conversation around it. */
export async function sourcesOf(item: ClubItem) {
  const found = await Promise.all(item.sourceIds.map((id) => captureWithContext(id)));
  return found.filter((s): s is SourceContext => s !== null).sort((a, b) => (a.capture.postedAt?.getTime() ?? 0) - (b.capture.postedAt?.getTime() ?? 0));
}
