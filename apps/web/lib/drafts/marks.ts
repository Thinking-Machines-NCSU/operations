import "server-only";
import { OPEN_REPLY, replyDrafts } from "@operations/core";
import { and, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../db";
import type { DraftStatus, DraftSummary } from "./view";

/** Every task with an open draft, for the lists. There are only ever a few. */
export async function draftMarks(): Promise<Record<string, DraftSummary>> {
  const rows = await getDb().select({ itemId: replyDrafts.itemId, kind: replyDrafts.kind, status: replyDrafts.status }).from(replyDrafts)
    .where(and(isNull(replyDrafts.runId), isNotNull(replyDrafts.itemId), inArray(replyDrafts.status, [...OPEN_REPLY])));
  return Object.fromEntries(rows.map((r) => [r.itemId!, { kind: r.kind, status: r.status as DraftStatus }]));
}
