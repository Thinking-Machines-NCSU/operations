import "server-only";
import { calendarEvents, captures, CLUB_ROLES, clubItems, SEARCH_TYPES, type SearchOptions, type ClubItem, type ClubRole, type ClubCalendar } from "@operations/core";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { AGENT, saveChange, saveNew } from "../activity";
import { Problem } from "../answer";
import { getDb } from "../db";
import { addTopic } from "../meetings/topics";
import { roomForRule, RULES_FULL, withHistory } from "../standing";
import { checkLessons, MAX_LESSONS } from "./reflect";
import { citeSection, meetingSchedule, type DocHit } from "../drive/search";
import { changesOnly } from "../drive/text";
import { find, type Finder } from "./find";
import { DEFAULT_LIMIT, MAX_BROWSE, MAX_LIMIT } from "./together";
import { linkedFile, nameLinks, sectionsOf, trailOf } from "./trail";
import { excerpt, ownedBy, wellFormed, type Capture, type Hit } from "./lookup";
import type { ToolDef } from "./llm";
import { ToolError } from "./tool-error";
import { draftReply, isOutside, limitForOutsideMail, markShown, quoteMail, shownText, type Mail } from "./mail";

// Tool definitions the agent sees. Every write cites the messages behind it (m12, m13...).

const sources = {
  type: "array",
  items: { type: "string" },
  description: "Refs of the messages (m12) or doc sections (d3) this is based on. Required.",
};
const role = { type: "string", enum: [...CLUB_ROLES], description: "Officer role that owns it." };
const eventRole = { type: "string", enum: [...CLUB_ROLES], description: "Officer role whose work it is, e.g. treasurer for a funding deadline. Leave out for whole-club events, such as general and officer meetings." };
const date = { type: "string", description: "YYYY-MM-DD (Eastern time)." };
const time = { type: "string", description: "HH:MM, 24-hour, Eastern time." };
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

const calendar = {
  type: "string", enum: ["officers", "members"],
  description: "Which Google calendar shows it. members: general meetings on the club's schedule; anyone can see the title, time and place. officers (default): everything else.",
};

const standing = { type: "boolean", description: "True if it says how the club does things from now on, like where updates get posted. You see those every time." };
const why = { type: "string", description: "For a standing rule: what was done or tried before, and why it's this way now. Added to the rule's history with the date." };

const NEW_NOTES = "Replaces the notes it has now, so keep what's still useful and add to it.";

export const TOOL_DEFS: ToolDef[] = [
  fn("create_task", "Add a task someone in the club needs to do.", {
    title: { type: "string", description: "Short imperative title, e.g. \"Book room for Thursday's meeting\"." },
    notes: { type: "string", description: "What whoever does it needs to know: links, the answer if there is one, constraints, who asked and why." },
    role,
    assignee: { type: "string", description: "Person's name if a specific officer owns it." },
    due_date: date,
    sources,
  }, ["title", "sources"]),
  fn("update_task", "Change an existing task: new details, new owner or date, or mark it done.", {
    ref: { type: "string", description: "Task ref, e.g. t3." },
    title: { type: "string" },
    notes: { type: "string", description: NEW_NOTES },
    role,
    assignee: { type: "string" },
    due_date: date,
    done: { type: "boolean" },
    sources,
  }, ["ref", "sources"]),
  fn("create_event", "Add something happening at a specific date: a meeting, speaker, tabling, deadline.", {
    title: { type: "string" },
    date,
    start_time: time,
    end_time: time,
    location: { type: "string" },
    calendar,
    role: eventRole,
    notes: { type: "string", description: "What people need to know about it: links, who it's for, what to bring." },
    sources,
  }, ["title", "date", "sources"]),
  fn("update_event", "Change an existing event's details.", {
    ref: { type: "string", description: "Event ref, e.g. e2." },
    title: { type: "string" },
    date,
    start_time: time,
    end_time: time,
    location: { type: "string" },
    calendar,
    role: eventRole,
    notes: { type: "string", description: NEW_NOTES },
    sources,
  }, ["ref", "sources"]),
  fn("remember", "Save one lasting fact about the club that isn't a task or event (a decision, a contact, how something works).", {
    fact: { type: "string", description: "One fact that makes sense on its own months from now: full names, and the date if it could change." },
    standing,
    why,
    sources,
  }, ["fact", "sources"]),
  fn("update_memory", "Change a remembered fact when something new replaces or adds to it. Give the whole fact as it is now.", {
    ref: { type: "string", description: "Memory ref, e.g. f4." },
    fact: { type: "string" },
    standing,
    why,
    sources,
  }, ["ref", "fact", "sources"]),
  fn("add_topic", "Put something on the list for the next officer meeting: a question to the officers that nobody answered, or something they have to decide together. Not for things one person can just do; those are tasks. Check the list first.", {
    text: { type: "string", description: "What to talk about, in one line that makes sense on its own: who raised it and what's needed." },
    sources,
  }, ["text", "sources"]),
  fn("delete_item", "Remove a task, event or memory that turned out wrong, duplicated, or cancelled.", {
    ref: { type: "string" },
    reason: { type: "string" },
    sources,
  }, ["ref", "reason", "sources"]),
];

/** For looking back at a week or a semester. The only way anything gets into that record. */
export const REFLECTION_TOOL_DEFS: ToolDef[] = [
  ...TOOL_DEFS.filter((t) => ["remember", "update_memory", "delete_item"].includes(t.function.name)),
  fn("save_reflection", "Save what you learned. Call it once, last.", {
    text: { type: "string", description: "What happened and what came of it, for your later reflections: at most 300 words for a week, 700 for a semester. Real examples, no filler. Empty if there was nothing." },
    lessons: { type: "array", items: { type: "string" }, description: `Every lesson that still applies, earlier ones included, most useful first. At most ${MAX_LESSONS}. This replaces the list.` },
  }, ["text", "lessons"]),
];
const REFLECTING = ["search", "read", ...REFLECTION_TOOL_DEFS.map((t) => t.function.name)];

/** What's shown on each side of something it reads. */
const AROUND = 5;
/** Longer changes nearby are cut; reading one shows it in full. */
const NEARBY_LENGTH = 600;
/** A linked file up to this long is shown whole. Otherwise, its sections and how each starts. */
const WHOLE_FILE = 6000, MAX_SECTIONS = 40;

export const LOOKUP_TOOL_DEFS: ToolDef[] = [
  fn("search", "Search everything the club has: Drive docs, past messages, GitHub activity, and all tasks, events and memories, including finished ones. Returns the best matches with short excerpts.", {
    query: { type: "string", description: "A few specific words, e.g. \"midtraining slides\". Names and topics work best." },
  }, ["query"]),
  fn("read", "Read one thing in full: a doc section (d3), an item with its sources (t2), a link to a club Drive file, or a message (m41) with what's around it in the same channel, email thread, GitHub repo or Drive file.", {
    ref: { type: "string", description: "A ref, or a docs.google.com link." },
  }, ["ref"]),
];

/** The search for runs that use both kinds together. */
export const SEARCH_WITH_OPTIONS: ToolDef = fn("search", "Search everything the club has by words and meaning, including finished tasks. A query alone is enough, and best when you don't know where something is or when it came up. The options only narrow it down: set one when you're sure, because everything outside it is left out. Don't search for current tasks and upcoming events; they're already in front of you.", {
  query: { type: "string", description: "A few specific words, without dates. Leave out to list everything from a person, place or time, newest first." },
  from: { type: "string", description: "Only things about or from this day on. YYYY-MM-DD. For one day, give the same from and to." },
  to: { type: "string", description: "Only things about or from this day or earlier. YYYY-MM-DD." },
  types: { type: "array", items: { type: "string", enum: [...SEARCH_TYPES] }, description: "Only these kinds. messages is Discord. Usually best left out: the same thing often comes up in several." },
  order: { type: "string", enum: ["best", "newest"], description: "best match first (default), or newest first for the latest of something." },
  person: { type: "string", description: "Only things by this person, e.g. \"Edgar\"." },
  place: { type: "string", description: "Only this Discord channel, GitHub repo or Drive file, by name, e.g. \"#announcements\"." },
  limit: { type: "integer", minimum: 1, maximum: MAX_BROWSE, description: `How many results, ${DEFAULT_LIMIT} if left out, up to ${MAX_LIMIT} with a query and ${MAX_BROWSE} without. Ask for more only on a broad topic.` },
}, []);

// ---------------------------------------------------------------------------------------------
// Execution against club_items. Validates everything the model sends.
// ---------------------------------------------------------------------------------------------

export type ToolContext = {
  /** Whose items these are: a test run's, or the club's own when null. */
  runId: string | null;
  batch: string;
  channelIds: string[];
  /** Every message up to now, oldest first. The agent may cite any of them. */
  timeline: MessageRef[];
  /** Oldest message in the timeline. */
  since: Date;
  lookupsLeft: number;
  /** Doc sections shown to the agent during this run. */
  docs: DocRefs;
  /** "Now" for the agent. */
  at: Date;
  mail: Mail;
  /** Which kind of search it uses. */
  finder: Finder;
  /** The daily review may change an item because of the date alone, with nothing to cite. */
  review?: boolean;
  /** Set while it looks back at a week or semester: it can only change memories, and saves what it learned here. */
  reflection?: { saved: boolean; save: (text: string, lessons: string[]) => Promise<void> };
};

export type MessageRef = { ref: string; capture: Capture };

/** Gives each doc section a short ref (d1, d2...) that stays the same for the whole run. */
export class DocRefs {
  private refs = new Map<string, DocHit>();
  private last = 0;
  add(hit: DocHit) {
    for (const [ref, h] of this.refs) if (h.section.id === hit.section.id) return ref;
    const ref = `d${++this.last}`;
    this.refs.set(ref, hit);
    return ref;
  }
  /** Brings back a ref from a saved brief. Without a hit (the section was edited since), the number just isn't reused. */
  restore(ref: string, hit?: DocHit) {
    if (hit) this.refs.set(ref, hit);
    this.last = Math.max(this.last, Number(ref.slice(1)));
  }
  get(ref: string) {
    return this.refs.get(ref);
  }
}

type Args = Record<string, unknown>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function str(a: Args, key: string, required = false): string | undefined {
  const v = a[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new ToolError(`${key} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new ToolError(`${key} must be a string`);
  return v.trim();
}
function dateArg(a: Args, key: string, required = false) {
  const v = str(a, key, required);
  if (v && (!DATE_RE.test(v) || Number.isNaN(Date.parse(v)))) throw new ToolError(`${key} must be YYYY-MM-DD`);
  return v;
}
function timeArg(a: Args, key: string) {
  const v = str(a, key);
  if (v && !TIME_RE.test(v)) throw new ToolError(`${key} must be HH:MM (24-hour)`);
  return v;
}
function roleArg(a: Args): ClubRole | undefined {
  const v = str(a, "role");
  if (v && !(CLUB_ROLES as readonly string[]).includes(v)) throw new ToolError(`role must be one of ${CLUB_ROLES.join(", ")}`);
  return v as ClubRole | undefined;
}
function searchOptions(a: Args): SearchOptions {
  const from = dateArg(a, "from"), to = dateArg(a, "to"), order = str(a, "order");
  if (from && to && from > to) throw new ToolError("from must not be after to");
  if (order && order !== "best" && order !== "newest") throw new ToolError("order must be best or newest");
  // Models sometimes send one type as plain text.
  const types = (a.types === undefined || a.types === null ? [] : Array.isArray(a.types) ? a.types : [a.types]).map((t) => {
    const type = SEARCH_TYPES.find((x) => x === t);
    if (!type) throw new ToolError(`types can be ${SEARCH_TYPES.join(", ")}`);
    return type;
  });
  const limit = Number(a.limit ?? DEFAULT_LIMIT), person = str(a, "person"), place = str(a, "place");
  return { ...(from ? { from } : {}), ...(to ? { to } : {}), ...(types.length ? { types } : {}), ...(order ? { order: order as "best" | "newest" } : {}), ...(person ? { person } : {}), ...(place ? { place } : {}), limit: Number.isInteger(limit) ? limit : DEFAULT_LIMIT };
}
async function sourceIds(a: Args, ctx: ToolContext): Promise<string[]> {
  const refs = a.sources;
  // What it learns there can come from a transcript or its own work, which have no refs. The rule's history says why.
  if (ctx.reflection && (refs === undefined || (Array.isArray(refs) && !refs.length))) return [];
  if (ctx.review && a.ref && (refs === undefined || (Array.isArray(refs) && !refs.length))) return [];
  if (!Array.isArray(refs) || refs.length === 0) throw new ToolError("sources must list at least one ref");
  const found = refs.map((r) => {
    const ref = typeof r === "string" ? r.trim() : "";
    const source = ctx.timeline.find((m) => m.ref === ref)?.capture ?? ctx.docs.get(ref);
    if (!source) throw new ToolError(`unknown source ref ${JSON.stringify(r)}`);
    return source;
  });
  // For now, code work is only background: a push doesn't say whether something is finished or needs doing.
  if (found.every((s) => "source" in s && s.source === "github")) throw new ToolError("GitHub activity alone can't add or change anything. Leave it, unless a message or doc says so too");
  return Promise.all(found.map((s) => ("source" in s ? s.id : citeSection(s))));
}

async function findItem(ctx: ToolContext, ref: string | undefined, kind?: ClubItem["kind"]) {
  if (!ref) throw new ToolError("ref is required");
  const [item] = await getDb()
    .select()
    .from(clubItems)
    .where(and(ownedBy(ctx.runId), eq(clubItems.ref, ref)))
    .limit(1);
  if (!item || item.deletedAt) throw new ToolError(`no item ${ref}`);
  if (kind && item.kind !== kind) throw new ToolError(`${ref} is a ${item.kind}, not a ${kind}`);
  return item;
}

async function nextRef(ctx: ToolContext, kind: ClubItem["kind"]) {
  const prefix = kind === "task" ? "t" : kind === "event" ? "e" : "f";
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(clubItems)
    .where(and(ownedBy(ctx.runId), eq(clubItems.kind, kind)));
  return `${prefix}${(row?.n ?? 0) + 1}`;
}

/** Anyone can see the members' calendar, so the agent only puts scheduled meetings there. Its other events go to the officers' one. */
async function calendarFor(a: Args, ctx: ToolContext, date: string): Promise<{ on: ClubCalendar; said: string }> {
  const asked = str(a, "calendar") ?? "officers";
  if (asked !== "officers" && asked !== "members") throw new ToolError("calendar must be officers or members");
  // It may hold a stranger's words, so it never goes straight to the public one.
  if (ctx.mail.limited) return { on: "officers", said: asked === "members" ? " on the officers' calendar: events from outside the club can't go straight to members" : "" };
  if (asked === "members" && !(await meetingSchedule(ctx.at)).some((m) => m.date === date)) {
    return { on: "officers", said: " on the officers' calendar: that date isn't a meeting on the club's schedule, so an officer has to publish it to members" };
  }
  return { on: asked, said: "" };
}

/** Standing rules are always in front of the agents, so a stranger's email can't make one, and there's a limit. */
async function standingArg(a: Args, ctx: ToolContext, now?: ClubItem) {
  if (a.standing === undefined || a.standing === null) return undefined;
  if (typeof a.standing !== "boolean") throw new ToolError("standing must be true or false");
  if (a.standing && ctx.mail.limited) throw new ToolError("Messages from outside the club can't make a standing rule. Save it as an ordinary memory instead");
  if (a.standing && !now?.standing && !(await roomForRule(ctx.runId))) throw new ToolError(RULES_FULL);
  return a.standing;
}
const dayOf = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: "America/New_York" });

async function madeInGoogle(itemId: string) {
  const [link] = await getDb().select().from(calendarEvents).where(eq(calendarEvents.itemId, itemId));
  return Boolean(link && link.eventId !== itemId.replaceAll("-", ""));
}

const mergeSources = (existing: string[], added: string[]) => [...new Set([...existing, ...added])];
const defined = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

/** Runs one tool call. Returns the text sent back to the model (errors included, so it can correct itself). */
export async function runTool(name: string, rawArgs: string, ctx: ToolContext): Promise<{ args: unknown; result: string }> {
  let args: Args;
  try {
    args = JSON.parse(rawArgs || "{}") as Args;
  } catch {
    return { args: rawArgs, result: "Error: arguments were not valid JSON" };
  }
  try {
    return { args, result: await dispatch(name, args, ctx) };
  } catch (e) {
    if (e instanceof ToolError) return { args, result: `Error: ${e.message}` };
    throw e;
  }
}

const said = (m: MessageRef, text = m.capture.text) => {
  const day = m.capture.postedAt?.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" });
  return `${m.ref} ${m.capture.context ?? ""} ${m.capture.author ?? "?"} (${day}): ${quoteMail(m.capture, text)}`;
};

/** One line about a match, with a ref the agent can read or cite. */
export function describeHit(h: Hit, ctx: ToolContext, length: number) {
  if (h.kind === "doc") return `${ctx.docs.add(h.doc)} “${h.doc.file.name}” ${h.doc.section.heading}: ${excerpt(h.doc.section.text, h.words, length)}`;
  if (h.kind === "item") return `${h.item.ref} [${h.item.kind}${h.item.done ? ", done" : ""}${h.item.standing ? ", standing rule" : ""}] ${h.item.title}${h.item.assignee ? ` (${h.item.assignee})` : ""}`;
  const m = ctx.timeline.find((t) => t.capture.id === h.captureId);
  // Outside email is left out until the batch is limited (see mail.ts).
  if (!m || (isOutside(ctx.mail.emails, m.capture) && !ctx.mail.limited)) return "";
  return said(m, excerpt(m.capture.text, h.words, length));
}

async function readFile(id: string, ctx: ToolContext) {
  const hits = await sectionsOf(id, ctx.at);
  if (!hits.length) throw new ToolError("That link isn't a file with text in the club's Drive");
  const whole = hits.reduce((n, h) => n + h.section.text.length, 0) <= WHOLE_FILE;
  return [
    `“${hits[0]!.file.name}”, ${hits.length} section${hits.length === 1 ? "" : "s"}${whole ? "" : ". It's long, so this is how each starts; read a section's ref for the rest"}`,
    ...hits.slice(0, MAX_SECTIONS).map((h) => `${ctx.docs.add(h)} ${h.section.heading}${whole ? `\n${h.section.text}` : `: ${excerpt(h.section.text, [], 160)}`}`),
    hits.length > MAX_SECTIONS && `${hits.length - MAX_SECTIONS} more sections; search finds them`,
  ].filter(Boolean).join("\n");
}

async function readRef(ref: string, ctx: ToolContext) {
  const linked = linkedFile(ref);
  if (linked) return readFile(linked, ctx);
  const doc = ctx.docs.get(ref);
  if (doc) return `“${doc.file.name}” ${doc.section.heading}\n${doc.section.text}`;
  const i = ctx.timeline.findIndex((m) => m.ref === ref);
  if (i >= 0) {
    // What's around it in the same channel, thread, repo or file, so a short reply makes sense.
    const trail = (m: MessageRef) => trailOf(m.capture, ctx.mail.emails.get(m.capture.id)?.threadId);
    const same = ctx.timeline.filter((m) => trail(m) === trail(ctx.timeline[i]!));
    const at = same.indexOf(ctx.timeline[i]!);
    const shown = same.slice(Math.max(0, at - AROUND), at + AROUND + 1);
    const nearby = (m: MessageRef) => {
      const text = changesOnly(shownText(m.capture));
      return (m.capture.source === "github" || m.capture.source === "google_drive") && text.length > NEARBY_LENGTH ? `${wellFormed(text.slice(0, NEARBY_LENGTH))}…` : text;
    };
    markShown(ctx.mail, shown.map((m) => m.capture));
    return shown.map((m) => (m.ref === ref ? said(m) : said(m, nearby(m)))).join("\n");
  }
  if (/^d\d+$/.test(ref)) throw new ToolError(`${ref} has been edited since the brief was written; search for it instead`);
  const item = await findItem(ctx, ref);
  // Sources can be older than the timeline, so read them from the database.
  const rows = item.sourceIds.length ? await getDb().select().from(captures).where(inArray(captures.id, item.sourceIds)).orderBy(asc(captures.postedAt)) : [];
  markShown(ctx.mail, rows);
  const from = rows.map((c): MessageRef => ctx.timeline.find((m) => m.capture.id === c.id) ?? { ref: "-", capture: c });
  return [
    `${item.ref} [${item.kind}${item.done ? ", done" : ""}${item.standing ? ", standing rule" : ""}] ${item.title}`,
    item.assignee && `Assignee: ${item.assignee}`, item.date && `Date: ${item.date}`, item.notes && `Notes: ${item.notes}`,
    from.length && `From:\n${from.map((m) => said(m, changesOnly(m.capture.text))).join("\n")}`,
  ].filter(Boolean).join("\n");
}

async function dispatch(name: string, a: Args, ctx: ToolContext): Promise<string> {
  const db = getDb();
  const now = new Date();
  if ((name === "search" || name === "read") && ctx.lookupsLeft-- <= 0) return "No lookups left for these messages. Decide with what you have.";
  if (ctx.mail.limited) {
    const allowed = await limitForOutsideMail(name, a, (ref) => findItem(ctx, ref));
    if (typeof allowed === "string") throw new ToolError(allowed);
    a = allowed;
  }
  if (ctx.reflection && !REFLECTING.includes(name)) throw new ToolError("You can only change memories while looking back");
  const change = (item: ClubItem, set: Partial<typeof clubItems.$inferInsert>, detail?: string) => db.transaction(async (tx) => {
    // As it is now: an officer may have clicked something since the agent read it, and that wins.
    const [current] = await tx.select().from(clubItems).where(eq(clubItems.id, item.id)).for("update");
    if (!current || current.deletedAt || current.done !== item.done) throw new ToolError(`${item.ref} was just changed by an officer, so it was left alone`);
    await saveChange(tx, AGENT, current, defined(set), detail);
  });
  // Not while handling outside email: its links are left as they are.
  const withNames = async (text: string) => (ctx.mail.limited ? text : nameLinks(text, ctx.at));
  switch (name) {
    case "search": {
      const hits = await find("search", str(a, "query", ctx.finder.mode !== "combined") ?? "", ctx, ctx.finder.mode === "combined" ? searchOptions(a) : undefined);
      const note = ctx.finder.mode === "combined" ? ctx.finder.ranked.at(-1)?.note : undefined; // It also says how a date in the query was read.
      markShown(ctx.mail, ctx.timeline.filter((m) => hits.some((h) => h.kind === "message" && h.captureId === m.capture.id)).map((m) => m.capture));
      return (await withNames(hits.map((h) => describeHit(h, ctx, 260)).filter(Boolean).join("\n"))).replace(/^(?=.)/, note ? `(${note})\n` : "") || (note ? `Nothing found. ${note}.` : "Nothing found");
    }
    case "read":
      return withNames(await readRef(str(a, "ref", true)!, ctx));
    case "create_task": {
      const ref = await nextRef(ctx, "task");
      const values = {
        runId: ctx.runId, kind: "task", ref, title: str(a, "title", true)!, notes: str(a, "notes"), role: roleArg(a),
        assignee: str(a, "assignee"), date: dateArg(a, "due_date"), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      } as const;
      await db.transaction((tx) => saveNew(tx, AGENT, values));
      return `Created task ${ref}`;
    }
    case "update_task": {
      const item = await findItem(ctx, str(a, "ref", true), "task");
      const done = a.done === undefined ? undefined : Boolean(a.done);
      await change(item, {
        title: str(a, "title"), notes: str(a, "notes"), role: roleArg(a), assignee: str(a, "assignee"),
        date: dateArg(a, "due_date"), done, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)),
      });
      return `Updated task ${item.ref}`;
    }
    case "create_event": {
      const { on, said } = await calendarFor(a, ctx, dateArg(a, "date", true)!);
      const ref = await nextRef(ctx, "event");
      const values = {
        runId: ctx.runId, kind: "event", ref, title: str(a, "title", true)!, date: dateArg(a, "date", true),
        startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"), location: str(a, "location"),
        notes: str(a, "notes"), role: roleArg(a), calendar: on, sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      } as const;
      await db.transaction((tx) => saveNew(tx, AGENT, values));
      return `Created event ${ref}${said}`;
    }
    case "update_event": {
      const item = await findItem(ctx, str(a, "ref", true), "event");
      const { on, said } = a.calendar && a.calendar !== item.calendar ? await calendarFor(a, ctx, dateArg(a, "date") ?? item.date ?? "") : { on: undefined, said: "" };
      await change(item, {
        title: str(a, "title"), date: dateArg(a, "date"), startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"),
        location: str(a, "location"), notes: str(a, "notes"), role: roleArg(a), calendar: on, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)),
      });
      return `Updated event ${item.ref}${said}`;
    }
    case "remember": {
      const ref = await nextRef(ctx, "memory");
      const values = {
        runId: ctx.runId, kind: "memory", ref, title: str(a, "fact", true)!, standing: await standingArg(a, ctx), notes: withHistory(null, str(a, "why"), dayOf(ctx.at)), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      } as const;
      await db.transaction((tx) => saveNew(tx, AGENT, values));
      return `Remembered ${ref}`;
    }
    case "update_memory": {
      const item = await findItem(ctx, str(a, "ref", true), "memory");
      await change(item, { title: str(a, "fact", true)!, standing: await standingArg(a, ctx, item), notes: withHistory(item, str(a, "why"), dayOf(ctx.at)), sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)) });
      return `Updated memory ${item.ref}`;
    }
    case "delete_item": {
      const item = await findItem(ctx, str(a, "ref", true), ctx.reflection ? "memory" : undefined);
      const reason = str(a, "reason", true)!;
      if (item.calendar === "members" && (await madeInGoogle(item.id))) throw new ToolError("an officer put that on the members' calendar, so only an officer can delete it. Create a task to check it instead");
      await change(item, {
        deletedAt: now, notes: [item.notes, `Deleted by agent: ${reason}`].filter(Boolean).join("\n"),
        sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)),
      }, reason);
      return `Deleted ${item.ref}`;
    }
    case "add_topic":
      return addTopic(AGENT, str(a, "text", true)!, { runId: ctx.runId, sourceIds: await sourceIds(a, ctx) }).then(() => "Added to the list for the next officer meeting", (e) => { throw e instanceof Problem ? new ToolError(e.message) : e; });
    case "save_reflection": {
      if (!ctx.reflection) throw new ToolError("There's nothing to look back on now");
      if (a.text !== undefined && a.text !== null && typeof a.text !== "string") throw new ToolError("text must be a string");
      if (!Array.isArray(a.lessons) || a.lessons.some((l) => typeof l !== "string")) throw new ToolError("lessons must be a list of strings, with every lesson that still applies");
      const lessons = (a.lessons as string[]).map((l) => wellFormed(l.replace(/\s+/g, " ").trim())).filter(Boolean);
      const wrong = checkLessons(lessons);
      if (wrong) throw new ToolError(wrong);
      await ctx.reflection.save(wellFormed(String(a.text ?? "").trim()), lessons);
      ctx.reflection.saved = true;
      return "Saved";
    }
    case "draft_reply":
      return draftReply(a, ctx);
    default:
      throw new ToolError(`unknown tool ${name}`);
  }
}
