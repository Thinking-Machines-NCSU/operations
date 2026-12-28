import "server-only";
import { CLUB_CALENDARS, calendarEvents, captures, clubItems, syncState, type CalendarContent, type CalendarEvent, type ClubCalendar, type ClubItem } from "@operations/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { BadPayload, list, need, obj, opt } from "../drive/ingest";
import { removeSecrets, tidy } from "../private";

// Keeps the club's events and Google Calendar the same, without a model. The script in integrations/calendar-sync sends
// what's on the calendars and carries out the changes returned here.
//
// An event is on the officers' calendar, the members' one, or only in the app (club_items.calendar). Changes go both ways:
// what Google last had is saved per event, so we can tell which side changed. If both did, the edit in Google wins.
// Anyone with the link can see the members' calendar, so our notes never go there.

const STATE_KEY = "calendar";
const TZ = "America/New_York";
/** Older events aren't put on the calendar, so filling the memory with a past semester doesn't. */
const PAST_DAYS = 7;
const MAX_PUSH = 25;

type Db = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type Ids = Record<ClubCalendar, string>;
export type Push = { itemId: string; calendarId: string; eventId: string; action: "put" | "delete"; exists: boolean; content?: CalendarContent; body?: object };

export async function handleCalendar(payload: unknown): Promise<object> {
  const p = obj(payload);
  if (p.type !== "check" && p.type !== "sync" && p.type !== "pushed") throw new BadPayload("unknown type");
  return getDb().transaction(async (tx) => {
    // One request at a time.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('calendar-sync'))`);
    const ids: Ids = { officers: need(p, "officersId"), members: need(p, "membersId") };
    if (ids.officers === ids.members) throw new BadPayload("the two calendars must be different");
    if (p.type === "pushed") for (const r of list(p.results)) await recordPush(tx, ids, r);
    if (p.type === "sync") {
      for (const c of list(p.calendars)) {
        const id = need(c, "id");
        const calendar = CLUB_CALENDARS.find((k) => ids[k] === id);
        if (!calendar) throw new BadPayload("unknown calendar");
        for (const e of list(c.events)) await readEvent(tx, id, calendar, e);
      }
    }
    const now = new Date();
    await tx.insert(syncState).values({ key: STATE_KEY, lastRunAt: now, meta: ids }).onConflictDoUpdate({ target: syncState.key, set: { lastRunAt: now, meta: ids } });
    return { push: await pending(tx, ids) };
  });
}

/** Which Google calendars are in use and when they were last checked, for the calendar page. */
export async function calendarState() {
  const [row] = await getDb().select().from(syncState).where(eq(syncState.key, STATE_KEY));
  return { ids: (row?.meta ?? {}) as Partial<Ids>, lastCheck: row?.lastRunAt ?? null };
}

/** The first day that's still put on a Google calendar. */
export const publishFrom = () => eastern(new Date(Date.now() - PAST_DAYS * 86_400_000)).date;

// --- Google to app -------------------------------------------------------------------------------

const eastern = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

function when(v: unknown) {
  const o = obj(v);
  if (typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date)) return { date: o.date, time: null };
  const d = new Date(need(o, "dateTime"));
  if (Number.isNaN(d.getTime())) throw new BadPayload("dateTime is not valid");
  return eastern(d);
}

const oneLine = (s: string) => tidy(removeSecrets(s.replace(/\u0000/g, "").replace(/\s+/g, " ")));

/** Google stores descriptions as simple HTML. */
const plain = (html: string) =>
  tidy(removeSecrets(html.replace(/\u0000/g, "").replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")));

function readContent(e: Record<string, unknown>): CalendarContent {
  const start = when(e.start);
  const end = when(e.end);
  return {
    title: oneLine(opt(e, "title", 500) ?? "") || "(no title)",
    date: start.date,
    start: start.time,
    end: start.time && (end.time === start.time ? hourAfter(start.time) : end.time),
    location: oneLine(opt(e, "location", 500) ?? "") || null,
    notes: plain(opt(e, "description", 8000) ?? "") || null,
  };
}

const idFor = (item: Pick<ClubItem, "id">) => item.id.replaceAll("-", "");
const itemIdFor = (eventId: string) => (/^[0-9a-f]{32}$/.test(eventId) ? eventId.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5") : null);

async function readEvent(tx: Db, calendarId: string, calendar: ClubCalendar, e: Record<string, unknown>) {
  const eventId = need(e, "id", 1024);
  const cancelled = e.status === "cancelled";
  const [row] = await tx.select({ link: calendarEvents, item: clubItems }).from(calendarEvents)
    .innerJoin(clubItems, eq(clubItems.id, calendarEvents.itemId))
    .where(and(eq(calendarEvents.calendarId, calendarId), eq(calendarEvents.eventId, eventId)));
  const now = new Date();

  if (cancelled) {
    // Deletions are only taken from Google saying so, never from an event missing in the list.
    if (!row || row.link.gone) return;
    await tx.update(calendarEvents).set({ gone: true, deletedInGoogle: !row.item.deletedAt, ...(row.item.deletedAt ? {} : { change: "deleted", changedAt: now }) }).where(eq(calendarEvents.itemId, row.item.id));
    if (!row.item.deletedAt) {
      await tx.update(clubItems).set({ deletedAt: now, updatedAt: now, notes: [row.item.notes, "Deleted in Google Calendar"].filter(Boolean).join("\n") }).where(eq(clubItems.id, row.item.id));
    }
    return;
  }

  const content = readContent(e);
  if (row) {
    const { link, item } = row;
    // We wrote the description of our own events, so changes to it there aren't read back.
    if (link.eventId === idFor(item)) content.notes = link.content.notes;
    const changed = (Object.keys(content) as (keyof CalendarContent)[]).filter((k) => content[k] !== link.content[k]);
    if (!changed.length && !link.gone) return;
    const column = { title: "title", date: "date", start: "startTime", end: "endTime", location: "location", notes: "notes" } as const;
    // Someone took it back out of Google's trash.
    const restored = link.gone && link.deletedInGoogle;
    if (link.gone && !restored) return; // We deleted it, and this list was made just before.
    const change = [restored && "brought back", ...changed.map((k) => `${k}: ${link.content[k] ?? "none"} → ${content[k] ?? "none"}`)].filter(Boolean).join("; ");
    await tx.update(calendarEvents).set({ content, gone: false, deletedInGoogle: false, change, changedAt: now }).where(eq(calendarEvents.itemId, item.id));
    await tx.update(clubItems).set({ ...Object.fromEntries(changed.map((k) => [column[k], content[k]])), ...(restored ? { deletedAt: null, calendar } : {}), updatedAt: now }).where(eq(clubItems.id, item.id));
    return;
  }

  // Known on the other calendar: a person moved it in Google, or we did and the script couldn't tell us.
  const [moved] = await tx.select({ link: calendarEvents, item: clubItems }).from(calendarEvents)
    .innerJoin(clubItems, eq(clubItems.id, calendarEvents.itemId)).where(eq(calendarEvents.eventId, eventId));
  if (moved) {
    const { link, item } = moved;
    if (eventId === idFor(item)) content.notes = null;
    const byPerson = !link.gone || link.deletedInGoogle;
    await tx.update(calendarEvents).set({ calendarId, content, gone: false, deletedInGoogle: false, ...(byPerson ? { change: `moved to the ${calendar}' calendar`, changedAt: now } : {}) }).where(eq(calendarEvents.itemId, item.id));
    if (byPerson) await tx.update(clubItems).set({ calendar, updatedAt: now, ...(link.deletedInGoogle ? { deletedAt: null } : {}) }).where(eq(clubItems.id, item.id));
    return;
  }

  // One of ours that arrived, but the script couldn't tell us.
  const ours = itemIdFor(eventId);
  if (ours) {
    const [item] = await tx.select().from(clubItems).where(and(eq(clubItems.id, ours), isNull(clubItems.runId)));
    if (item) {
      await tx.insert(calendarEvents).values({ itemId: item.id, calendarId, eventId, content: { ...content, notes: null } });
      return;
    }
  }

  // New: someone added it in Google.
  const label = calendar === "officers" ? "Officers' calendar" : "Members' calendar";
  const url = opt(e, "url", 1000);
  const time = content.start ? ` ${content.start}–${content.end}` : ", all day";
  const created = new Date(opt(e, "created") ?? now);
  const ref = `${calendarId}:${eventId}`;
  await tx.insert(captures).values({
    source: "calendar", externalRef: ref, channelId: "calendar", context: label, author: oneLine(opt(e, "creator") ?? "") || "Google Calendar",
    text: [content.title, `${content.date}${time}`, content.location, content.notes].filter(Boolean).join("\n"),
    url: url?.startsWith("https://www.google.com/calendar/") || url?.startsWith("https://calendar.google.com/") ? url : null,
    postedAt: Number.isNaN(created.getTime()) ? now : created, processedAt: now,
  }).onConflictDoNothing();
  const [capture] = await tx.select({ id: captures.id }).from(captures).where(and(eq(captures.source, "calendar"), eq(captures.externalRef, ref)));
  const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(clubItems).where(and(isNull(clubItems.runId), eq(clubItems.kind, "event")));
  const [item] = await tx.insert(clubItems).values({
    kind: "event", ref: `e${count!.n + 1}`, title: content.title, date: content.date, startTime: content.start, endTime: content.end,
    location: content.location, notes: content.notes, calendar, sourceIds: [capture!.id], createdInBatch: "Google Calendar",
  }).returning({ id: clubItems.id });
  await tx.insert(calendarEvents).values({ itemId: item!.id, calendarId, eventId, content, change: "added", changedAt: now });
}

// --- App to Google -------------------------------------------------------------------------------

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const hourAfter = (t: string) => `${String((Number(t.slice(0, 2)) + 1) % 24).padStart(2, "0")}${t.slice(2)}`;
const dayAfter = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);

/** What the calendar should show for an item. Google needs an end, so without one it's an hour. */
function wanted(item: ClubItem): CalendarContent {
  const start = item.startTime;
  return {
    title: item.title.trim(), date: item.date!, start,
    end: start && (item.endTime && item.endTime !== start ? item.endTime : hourAfter(start)),
    location: item.location?.trim() || null, notes: item.notes?.trim() || null,
  };
}

const FOOTER = "Kept up to date by the club's operations app. If you change the title, time or place here, the app follows.";

function body(c: CalendarContent, had: CalendarContent | undefined, describe: boolean) {
  const at = (day: string, time: string | null) => (time ? { dateTime: `${day}T${time}:00`, timeZone: TZ, date: null } : { date: day, dateTime: null, timeZone: null });
  const moved = !had || c.date !== had.date || c.start !== had.start || c.end !== had.end;
  return {
    status: "confirmed", summary: c.title, location: c.location ?? "",
    // Sent only when they change, so an event lasting several days keeps its length.
    ...(moved ? { start: at(c.date, c.start), end: c.start ? at(minutes(c.end!) > minutes(c.start) ? c.date : dayAfter(c.date), c.end) : at(dayAfter(c.date), null) } : {}),
    ...(describe ? { description: [c.notes, FOOTER].filter(Boolean).join("\n\n") } : {}),
  };
}

/** What still has to change in Google. */
async function pending(tx: Db, ids: Ids): Promise<Push[]> {
  const cutoff = publishFrom();
  const rows = await tx.select({ item: clubItems, link: calendarEvents }).from(clubItems)
    .leftJoin(calendarEvents, eq(calendarEvents.itemId, clubItems.id))
    .where(and(isNull(clubItems.runId), eq(clubItems.kind, "event")));
  const out: Push[] = [];
  for (const { item, link } of rows) {
    if (link && !Object.values(ids).includes(link.calendarId)) continue; // On a calendar we no longer use.
    const push = change(item, link, ids, cutoff);
    if (push) out.push(push);
    if (out.length === MAX_PUSH) break;
  }
  return out;
}

function change(item: ClubItem, saved: CalendarEvent | null, ids: Ids, cutoff: string): Push | null {
  const target = item.deletedAt || !item.date || !item.calendar ? null : ids[item.calendar];
  // Taken off, or moving: it leaves the old calendar first, and is added to the new one in the next round.
  if (saved && !saved.gone && saved.calendarId !== target) return { itemId: item.id, calendarId: saved.calendarId, eventId: saved.eventId, action: "delete", exists: true };
  if (!target) return null;
  const link = saved?.calendarId === target ? saved : null;
  if (!link && item.date! < cutoff) return null;
  const eventId = link?.eventId ?? idFor(item);
  const base = { itemId: item.id, calendarId: target, eventId, exists: Boolean(link) };
  const ours = eventId === idFor(item);
  const content = wanted(item);
  // The description of an event a person made is theirs.
  if (!ours && link) content.notes = link.content.notes;
  else if (item.calendar === "members") content.notes = null;
  const had = link && !link.gone ? link.content : undefined;
  if (had && (Object.keys(content) as (keyof CalendarContent)[]).every((k) => content[k] === had[k])) return null;
  return { ...base, action: "put", content, body: body(content, had, ours && item.calendar === "officers") };
}

async function recordPush(tx: Db, ids: Ids, r: Record<string, unknown>) {
  const itemId = need(r, "itemId", 36);
  if (!/^[0-9a-f-]{36}$/.test(itemId)) throw new BadPayload("itemId is not valid");
  const calendarId = need(r, "calendarId");
  if (!Object.values(ids).includes(calendarId)) throw new BadPayload("unknown calendar");
  if (r.action === "delete") {
    await tx.update(calendarEvents).set({ gone: true, deletedInGoogle: false }).where(and(eq(calendarEvents.itemId, itemId), eq(calendarEvents.calendarId, calendarId)));
    return;
  }
  const c = obj(r.content);
  const text = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : null);
  const content: CalendarContent = { title: need(c, "title", 5000), date: need(c, "date", 10), start: text("start"), end: text("end"), location: text("location"), notes: text("notes") };
  const [item] = await tx.select({ id: clubItems.id }).from(clubItems).where(and(eq(clubItems.id, itemId), isNull(clubItems.runId)));
  if (!item) return;
  const place = { calendarId, eventId: need(r, "eventId", 1024) };
  await tx.insert(calendarEvents).values({ itemId, ...place, content })
    .onConflictDoUpdate({ target: calendarEvents.itemId, set: { ...place, content, gone: false, deletedInGoogle: false } });
}
