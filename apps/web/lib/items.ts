import "server-only";
import { captures, type Capture, type ClubItem } from "@operations/core";
import { inArray } from "drizzle-orm";
import { getDb } from "./db";

/** Looks up what each item came from, oldest first. */
export async function itemSources(items: ClubItem[]): Promise<(item: ClubItem) => Capture[]> {
  const ids = [...new Set(items.flatMap((i) => i.sourceIds))];
  const rows = ids.length ? await getDb().select().from(captures).where(inArray(captures.id, ids)) : [];
  const byId = new Map(rows.map((c) => [c.id, c]));
  return (item) =>
    item.sourceIds
      .map((id) => byId.get(id))
      .filter((c): c is Capture => Boolean(c))
      .sort((a, b) => (a.postedAt?.getTime() ?? 0) - (b.postedAt?.getTime() ?? 0));
}
