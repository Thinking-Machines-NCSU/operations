import "server-only";
import { captures, CLUB_ROLES, clubItems, type ClubItem, type ClubRole } from "@operations/core";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { citeSection, type DocHit } from "../drive/search";
import { changesOnly } from "../drive/text";
import { excerpt, lookup, ownedBy, type Capture, type Hit } from "./lookup";
import type { ToolDef } from "./llm";

// Tool definitions the agent sees. Every write cites the messages behind it (m12, m13...).

const sources = {
  type: "array",
  items: { type: "string" },
  description: "Refs of the messages (m12) or doc sections (d3) this is based on. Required.",
};
const role = { type: "string", enum: [...CLUB_ROLES], description: "Officer role that owns it." };
const date = { type: "string", description: "YYYY-MM-DD (Eastern time)." };
const time = { type: "string", description: "HH:MM, 24-hour, Eastern time." };
const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[]): ToolDef => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required, additionalProperties: false } },
});

export const TOOL_DEFS: ToolDef[] = [
  fn("create_task", "Add a task someone in the club needs to do.", {
    title: { type: "string", description: "Short imperative title, e.g. \"Book room for Thursday's meeting\"." },
    notes: { type: "string", description: "Useful detail: links, constraints, who asked." },
    role,
    assignee: { type: "string", description: "Person's name if a specific officer owns it." },
    due_date: date,
    sources,
  }, ["title", "sources"]),
  fn("update_task", "Change an existing task: new details, new owner or date, or mark it done.", {
    ref: { type: "string", description: "Task ref, e.g. t3." },
    title: { type: "string" },
    notes: { type: "string" },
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
    notes: { type: "string" },
    sources,
  }, ["title", "date", "sources"]),
  fn("update_event", "Change an existing event's details.", {
    ref: { type: "string", description: "Event ref, e.g. e2." },
    title: { type: "string" },
    date,
    start_time: time,
    end_time: time,
    location: { type: "string" },
    notes: { type: "string" },
    sources,
  }, ["ref", "sources"]),
  fn("remember", "Save one lasting fact about the club that isn't a task or event (a decision, a contact, how something works).", {
    fact: { type: "string", description: "One fact that makes sense on its own months from now: full names, and the date if it could change." },
    sources,
  }, ["fact", "sources"]),
  fn("update_memory", "Change a remembered fact when something new replaces or adds to it. Give the whole fact as it is now.", {
    ref: { type: "string", description: "Memory ref, e.g. f4." },
    fact: { type: "string" },
    sources,
  }, ["ref", "fact", "sources"]),
  fn("delete_item", "Remove a task, event or memory that turned out wrong, duplicated, or cancelled.", {
    ref: { type: "string" },
    reason: { type: "string" },
    sources,
  }, ["ref", "reason", "sources"]),
];

/** The part of its context the agent chooses: messages and doc sections it wants to keep seeing. */
export const MAX_PINS = 8;
const PIN_DAYS = 7;
export const PIN_TOOL_DEF = fn("pin", "Keep messages or doc sections in view for the next week. You'll see their actual text each time, so there's nothing to rewrite. Pin the same refs again to keep them longer.", {
  sources: { type: "array", items: { type: "string" }, description: "Refs to keep in view: messages (m12) or doc sections (d3)." },
  why: { type: "string", description: "Why it matters later, in a few words, e.g. \"nobody answered this\"." },
}, ["sources", "why"]);

export const LOOKUP_TOOL_DEFS: ToolDef[] = [
  fn("search", "Search everything the club has: Drive docs, past Discord messages, and all tasks, events and memories, including finished ones. Returns the best matches with short excerpts.", {
    query: { type: "string", description: "A few specific words, e.g. \"midtraining slides\". Names and topics work best." },
  }, ["query"]),
  fn("read", "Read one thing in full by its ref: a doc section (d3), a message with the conversation around it (m41), or an item with its sources (t2).", {
    ref: { type: "string" },
  }, ["ref"]),
];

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

class ToolError extends Error {}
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
async function sourceIds(a: Args, ctx: ToolContext): Promise<string[]> {
  const refs = a.sources;
  if (!Array.isArray(refs) || refs.length === 0) throw new ToolError("sources must list at least one ref");
  const found = refs.map((r) => {
    const ref = typeof r === "string" ? r.trim() : "";
    const source = ctx.timeline.find((m) => m.ref === ref)?.capture.id ?? ctx.docs.get(ref);
    if (!source) throw new ToolError(`unknown source ref ${JSON.stringify(r)}`);
    return source;
  });
  return Promise.all(found.map((s) => (typeof s === "string" ? s : citeSection(s))));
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
  const prefix = { task: "t", event: "e", memory: "f", pin: "p" }[kind];
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(clubItems)
    .where(and(ownedBy(ctx.runId), eq(clubItems.kind, kind)));
  return `${prefix}${(row?.n ?? 0) + 1}`;
}

/** Pins still worth showing. One is dropped on its own once every source it points to is behind a task, event or memory. */
export async function activePins(runId: string | null, today: string) {
  const items = await getDb().select().from(clubItems).where(and(ownedBy(runId), isNull(clubItems.deletedAt))).orderBy(asc(clubItems.createdAt));
  const coveredBy = (id: string) => items.find((i) => i.kind !== "pin" && i.sourceIds.includes(id))?.ref;
  return { pins: items.filter((i) => i.kind === "pin" && i.date! >= today && !i.sourceIds.every(coveredBy)), coveredBy };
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

export const said = (m: MessageRef, text = m.capture.text) => {
  const day = m.capture.postedAt?.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" });
  return `${m.ref} ${m.capture.context ?? ""} ${m.capture.author ?? "?"} (${day}): ${text}`;
};

/** One line about a match, with a ref the agent can read or cite. */
export function describeHit(h: Hit, ctx: ToolContext, length: number) {
  if (h.kind === "doc") return `${ctx.docs.add(h.doc)} “${h.doc.file.name}” ${h.doc.section.heading}: ${excerpt(h.doc.section.text, h.words, length)}`;
  if (h.kind === "item") return `${h.item.ref} [${h.item.kind}${h.item.done ? ", done" : ""}] ${h.item.title}${h.item.assignee ? ` (${h.item.assignee})` : ""}`;
  const m = ctx.timeline.find((t) => t.capture.id === h.captureId);
  return m ? said(m, excerpt(m.capture.text, h.words, length)) : "";
}

async function readRef(ref: string, ctx: ToolContext) {
  const doc = ctx.docs.get(ref);
  if (doc) return `“${doc.file.name}” ${doc.section.heading}\n${doc.section.text}`;
  const i = ctx.timeline.findIndex((m) => m.ref === ref);
  if (i >= 0) {
    // Nearby messages in the same channel, so a short reply makes sense.
    const channel = ctx.timeline.filter((m) => m.capture.channelId === ctx.timeline[i]!.capture.channelId);
    const at = channel.indexOf(ctx.timeline[i]!);
    return channel.slice(Math.max(0, at - 5), at + 6).map((m) => (m.ref === ref ? said(m) : said(m, changesOnly(m.capture.text)))).join("\n");
  }
  if (/^d\d+$/.test(ref)) throw new ToolError(`${ref} has been edited since the brief was written; search for it instead`);
  const item = await findItem(ctx, ref);
  // Sources can be older than the timeline, so read them from the database.
  const rows = item.sourceIds.length ? await getDb().select().from(captures).where(inArray(captures.id, item.sourceIds)).orderBy(asc(captures.postedAt)) : [];
  const from = rows.map((c): MessageRef => ctx.timeline.find((m) => m.capture.id === c.id) ?? { ref: "-", capture: c });
  return [
    `${item.ref} [${item.kind}${item.done ? ", done" : ""}] ${item.title}`,
    item.assignee && `Assignee: ${item.assignee}`, item.date && `Date: ${item.date}`, item.notes && `Notes: ${item.notes}`,
    from.length && `From:\n${from.map((m) => said(m, changesOnly(m.capture.text))).join("\n")}`,
  ].filter(Boolean).join("\n");
}

async function dispatch(name: string, a: Args, ctx: ToolContext): Promise<string> {
  const db = getDb();
  const now = new Date();
  if ((name === "search" || name === "read") && ctx.lookupsLeft-- <= 0) return "No lookups left for these messages. Decide with what you have.";
  switch (name) {
    case "search": {
      const hits = await lookup(str(a, "query", true)!, ctx, 6);
      return hits.map((h) => describeHit(h, ctx, 260)).filter(Boolean).join("\n") || "Nothing found";
    }
    case "read":
      return readRef(str(a, "ref", true)!, ctx);
    case "create_task": {
      const ref = await nextRef(ctx, "task");
      await db.insert(clubItems).values({
        runId: ctx.runId, kind: "task", ref, title: str(a, "title", true)!, notes: str(a, "notes"), role: roleArg(a),
        assignee: str(a, "assignee"), date: dateArg(a, "due_date"), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Created task ${ref}`;
    }
    case "update_task": {
      const item = await findItem(ctx, str(a, "ref", true), "task");
      const done = a.done === undefined ? undefined : Boolean(a.done);
      await db.update(clubItems).set(defined({
        title: str(a, "title"), notes: str(a, "notes"), role: roleArg(a), assignee: str(a, "assignee"),
        date: dateArg(a, "due_date"), done, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      })).where(eq(clubItems.id, item.id));
      return `Updated task ${item.ref}`;
    }
    case "create_event": {
      const ref = await nextRef(ctx, "event");
      await db.insert(clubItems).values({
        runId: ctx.runId, kind: "event", ref, title: str(a, "title", true)!, date: dateArg(a, "date", true),
        startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"), location: str(a, "location"),
        notes: str(a, "notes"), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Created event ${ref}`;
    }
    case "update_event": {
      const item = await findItem(ctx, str(a, "ref", true), "event");
      await db.update(clubItems).set(defined({
        title: str(a, "title"), date: dateArg(a, "date"), startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"),
        location: str(a, "location"), notes: str(a, "notes"), sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      })).where(eq(clubItems.id, item.id));
      return `Updated event ${item.ref}`;
    }
    case "remember": {
      const ref = await nextRef(ctx, "memory");
      await db.insert(clubItems).values({
        runId: ctx.runId, kind: "memory", ref, title: str(a, "fact", true)!, sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Remembered ${ref}`;
    }
    case "update_memory": {
      const item = await findItem(ctx, str(a, "ref", true), "memory");
      await db.update(clubItems).set({
        title: str(a, "fact", true)!, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      }).where(eq(clubItems.id, item.id));
      return `Updated memory ${item.ref}`;
    }
    case "pin": {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(ctx.at);
      const until = new Date(Date.parse(today) + PIN_DAYS * 86_400_000).toISOString().slice(0, 10);
      const why = str(a, "why", true)!;
      const ids = await sourceIds(a, ctx);
      const { pins, coveredBy } = await activePins(ctx.runId, today);
      const covering = ids.map(coveredBy);
      if (covering.every(Boolean)) throw new ToolError(`already kept in ${[...new Set(covering)].join(", ")}; put anything missing in its notes instead`);
      const same = pins.find((p) => ids.every((id) => p.sourceIds.includes(id)));
      if (same) {
        await db.update(clubItems).set({ title: why, date: until, updatedAt: now }).where(eq(clubItems.id, same.id));
        return `Kept ${same.ref} until ${until}`;
      }
      if (pins.length >= MAX_PINS) throw new ToolError(`you already have ${MAX_PINS} pins; delete one first`);
      const ref = await nextRef(ctx, "pin");
      await db.insert(clubItems).values({ runId: ctx.runId, kind: "pin", ref, title: why, date: until, sourceIds: ids, createdInBatch: ctx.batch });
      return `Pinned as ${ref} until ${until}`;
    }
    case "delete_item": {
      const item = await findItem(ctx, str(a, "ref", true));
      const reason = str(a, "reason", true)!;
      await db.update(clubItems).set({
        deletedAt: now, notes: [item.notes, `Deleted by agent: ${reason}`].filter(Boolean).join("\n"),
        sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      }).where(eq(clubItems.id, item.id));
      return `Deleted ${item.ref}`;
    }
    default:
      throw new ToolError(`unknown tool ${name}`);
  }
}
