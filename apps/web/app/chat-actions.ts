"use server";
import { CLUB_ROLES } from "@operations/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Undoable } from "@/lib/agent/chat-types";
import { undoable } from "@/lib/agent/chat";
import { officerChange } from "@/lib/activity";
import { requireOfficer } from "@/lib/auth";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(), time = z.string().regex(/^\d{2}:\d{2}$/).nullable(), text = z.string().max(5000).nullable();
const Ask = z.object({
  id: z.uuid(), at: z.iso.datetime(),
  to: z.strictObject({ title: z.string().min(1).max(2000), notes: text, role: z.enum(CLUB_ROLES).nullable(), assignee: text, date: day, startTime: time, endTime: time, location: text, done: z.boolean(), standing: z.boolean() }).partial(),
});

/**
 * Puts an item back to how it was before the agent changed it in the chat. Returns what's needed to undo that in turn,
 * or null if the item has changed since `at`, so nobody's newer edit is lost.
 */
export async function putBack(ask: { id: string; at: string; to: Undoable }): Promise<{ before: Undoable; at: string } | null> {
  const officer = await requireOfficer();
  const { id, at, to } = Ask.parse(ask);
  let before: Undoable = {};
  const after = await officerChange(id, officer, (item) => {
    if (item.deletedAt || item.updatedAt.toISOString() !== new Date(at).toISOString()) return null;
    before = undoable(item, { ...item, ...to });
    return to;
  });
  for (const page of ["/", "/memory", "/calendar"]) revalidatePath(page);
  return after ? { before, at: after.updatedAt.toISOString() } : null;
}
