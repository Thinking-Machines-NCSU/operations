import "server-only";
import { calendarEvents, clubItems, type Capture, type ClubItem } from "@operations/core";
import { and, eq, isNull, ne } from "drizzle-orm";
import { postedAt } from "@/components/dates";
import type { ItemDetails, SourceMessage, SourceView } from "@/components/item-details";
import type { Item } from "@/components/items";
import { calendarState, publishFrom } from "./calendar/sync";
import { getDb } from "./db";
import { changesOnly } from "./drive/text";
import { captureWithContext, type SourceContext } from "./sources";

const APP: Record<Capture["source"], string | null> = {
  discord_channel: "Discord", google_drive: "Drive", gmail: "Gmail", calendar: "Google Calendar", github: "GitHub", linear: "Linear", manual: null,
};
/** The calendar script checks every 5 minutes. */
const QUIET_TOO_LONG_MS = 20 * 60_000;
export const isQuiet = (lastCheck: Date | null) => !lastCheck || Date.now() - lastCheck.getTime() > QUIET_TOO_LONG_MS;

/** The parts of an item that go to the browser. */
export const forBrowser = ({ id, kind, title, role, assignee, date, startTime, endTime, location, notes, done, calendar }: ClubItem): Item =>
  ({ id, kind, title, role, assignee, date, startTime, endTime, location, notes, done, calendar });

const message = (c: Capture): SourceMessage => ({ id: c.id, from: c.author ?? c.context ?? "Unknown", at: postedAt(c.postedAt), text: changesOnly(c.text).trim() });
function sourceView({ capture, before, after, docNow }: SourceContext): SourceView {
  const main = message(capture), now = docNow?.text.trim();
  return { ...main, app: APP[capture.source], context: capture.author ? capture.context : null, url: capture.url, before: before.map(message), after: after.map(message), now: now && now !== main.text ? now : null };
}

/** What Google Calendar still has to do about an event, in words. */
async function sharingStatus(event: ClubItem) {
  const [google, [link]] = await Promise.all([calendarState(), getDb().select().from(calendarEvents).where(eq(calendarEvents.itemId, event.id))]);
  const there = link && !link.gone;
  if (event.calendar ? there && link.calendarId === google.ids[event.calendar] : !there) return null;
  if (event.calendar && !link && event.date && event.date < publishFrom()) return "Too old to add to Google Calendar.";
  if (isQuiet(google.lastCheck)) return "Google Calendar will change once it's checking in again.";
  return event.calendar ? "Shows up on Google Calendar within about 5 minutes." : "Coming off Google Calendar within about 5 minutes.";
}

/** One of the club's own tasks or events, with where it came from, oldest first. It may be done. Null if there's none. */
export async function itemDetails(id: string): Promise<ItemDetails | null> {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [item] = await getDb().select().from(clubItems)
    .where(and(eq(clubItems.id, id), isNull(clubItems.runId), isNull(clubItems.deletedAt), ne(clubItems.kind, "memory")));
  if (!item) return null;
  const [found, sharing] = await Promise.all([
    Promise.all(item.sourceIds.map((s) => captureWithContext(s))),
    item.kind === "event" ? sharingStatus(item) : null,
  ]);
  const sources = found.filter((s): s is SourceContext => s !== null).sort((a, b) => (a.capture.postedAt?.getTime() ?? 0) - (b.capture.postedAt?.getTime() ?? 0));
  return { item: forBrowser(item), sources: sources.map(sourceView), sharing };
}
