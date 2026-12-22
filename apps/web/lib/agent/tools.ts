import "server-only";
import { CLUB_ROLES, testItems, type ClubRole, type TestItem } from "@operations/core";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { citeSection, searchDocs, type DocHit } from "../drive/search";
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
  fn("remember", "Save a durable fact about the club that isn't a task or event (a decision, a contact, how something works).", {
    fact: { type: "string" },
    sources,
  }, ["fact", "sources"]),
  fn("update_memory", "Correct or extend a remembered fact.", {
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

/** Added when club docs have been synced from Drive. */
export const DOC_TOOL_DEFS: ToolDef[] = [
  fn("search_docs", "Search the club's Google Drive docs (meeting plans, topics, roles, contacts, past semesters). Returns the best sections with short excerpts.", {
    query: { type: "string", description: "A few keywords, e.g. \"midtraining slides\"." },
  }, ["query"]),
  fn("read_section", "Read a whole doc section.", {
    ref: { type: "string", description: "Doc ref, e.g. d3." },
  }, ["ref"]),
];

// ---------------------------------------------------------------------------------------------
// Execution against the sandbox (test_items). Validates everything the model sends.
// ---------------------------------------------------------------------------------------------

export type ToolContext = {
  runId: string;
  batch: string;
  /** Message refs the agent may cite (this batch and earlier), → capture id. */
  refToCapture: Map<string, string>;
  /** Doc sections shown to the agent during this run. */
  docs: DocRefs;
  /** "Now" for the agent. */
  at: Date;
};

/** Gives each doc section a short ref (d1, d2...) that stays the same for the whole run. */
export class DocRefs {
  private refs = new Map<string, DocHit>();
  add(hit: DocHit) {
    for (const [ref, h] of this.refs) if (h.section.id === hit.section.id) return ref;
    const ref = `d${this.refs.size + 1}`;
    this.refs.set(ref, hit);
    return ref;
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
    const source = ctx.refToCapture.get(ref) ?? ctx.docs.get(ref);
    if (!source) throw new ToolError(`unknown source ref ${JSON.stringify(r)}`);
    return source;
  });
  return Promise.all(found.map((s) => (typeof s === "string" ? s : citeSection(s))));
}

async function findItem(ctx: ToolContext, ref: string | undefined, kind?: TestItem["kind"]) {
  if (!ref) throw new ToolError("ref is required");
  const [item] = await getDb()
    .select()
    .from(testItems)
    .where(and(eq(testItems.runId, ctx.runId), eq(testItems.ref, ref)))
    .limit(1);
  if (!item || item.deletedAt) throw new ToolError(`no item ${ref}`);
  if (kind && item.kind !== kind) throw new ToolError(`${ref} is a ${item.kind}, not a ${kind}`);
  return item;
}

async function nextRef(ctx: ToolContext, kind: TestItem["kind"]) {
  const prefix = kind === "task" ? "t" : kind === "event" ? "e" : "f";
  const [row] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(testItems)
    .where(and(eq(testItems.runId, ctx.runId), eq(testItems.kind, kind)));
  return `${prefix}${(row?.n ?? 0) + 1}`;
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

async function dispatch(name: string, a: Args, ctx: ToolContext): Promise<string> {
  const db = getDb();
  const now = new Date();
  switch (name) {
    case "search_docs": {
      const hits = await searchDocs(str(a, "query", true)!, ctx.at);
      if (!hits.length) return "Nothing found";
      return hits.map((h) => `${ctx.docs.add(h)} “${h.file.name}” ${h.section.heading || "(top of doc)"}: ${h.snippet.replace(/\s+/g, " ")}`).join("\n");
    }
    case "read_section": {
      const ref = str(a, "ref", true)!;
      const hit = ctx.docs.get(ref);
      if (!hit) throw new ToolError(`unknown doc ref ${ref}; search first`);
      return `“${hit.file.name}” ${hit.section.heading}\n${hit.section.text}`;
    }
    case "create_task": {
      const ref = await nextRef(ctx, "task");
      await db.insert(testItems).values({
        runId: ctx.runId, kind: "task", ref, title: str(a, "title", true)!, notes: str(a, "notes"), role: roleArg(a),
        assignee: str(a, "assignee"), date: dateArg(a, "due_date"), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Created task ${ref}`;
    }
    case "update_task": {
      const item = await findItem(ctx, str(a, "ref", true), "task");
      const done = a.done === undefined ? undefined : Boolean(a.done);
      await db.update(testItems).set(defined({
        title: str(a, "title"), notes: str(a, "notes"), role: roleArg(a), assignee: str(a, "assignee"),
        date: dateArg(a, "due_date"), done, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      })).where(eq(testItems.id, item.id));
      return `Updated task ${item.ref}`;
    }
    case "create_event": {
      const ref = await nextRef(ctx, "event");
      await db.insert(testItems).values({
        runId: ctx.runId, kind: "event", ref, title: str(a, "title", true)!, date: dateArg(a, "date", true),
        startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"), location: str(a, "location"),
        notes: str(a, "notes"), sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Created event ${ref}`;
    }
    case "update_event": {
      const item = await findItem(ctx, str(a, "ref", true), "event");
      await db.update(testItems).set(defined({
        title: str(a, "title"), date: dateArg(a, "date"), startTime: timeArg(a, "start_time"), endTime: timeArg(a, "end_time"),
        location: str(a, "location"), notes: str(a, "notes"), sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      })).where(eq(testItems.id, item.id));
      return `Updated event ${item.ref}`;
    }
    case "remember": {
      const ref = await nextRef(ctx, "memory");
      await db.insert(testItems).values({
        runId: ctx.runId, kind: "memory", ref, title: str(a, "fact", true)!, sourceIds: await sourceIds(a, ctx), createdInBatch: ctx.batch,
      });
      return `Remembered ${ref}`;
    }
    case "update_memory": {
      const item = await findItem(ctx, str(a, "ref", true), "memory");
      await db.update(testItems).set({
        title: str(a, "fact", true)!, sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      }).where(eq(testItems.id, item.id));
      return `Updated memory ${item.ref}`;
    }
    case "delete_item": {
      const item = await findItem(ctx, str(a, "ref", true));
      const reason = str(a, "reason", true)!;
      await db.update(testItems).set({
        deletedAt: now, notes: [item.notes, `Deleted by agent: ${reason}`].filter(Boolean).join("\n"),
        sourceIds: mergeSources(item.sourceIds, await sourceIds(a, ctx)), updatedAt: now,
      }).where(eq(testItems.id, item.id));
      return `Deleted ${item.ref}`;
    }
    default:
      throw new ToolError(`unknown tool ${name}`);
  }
}
