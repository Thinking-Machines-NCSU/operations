import "server-only";
import { captures, officers, testItems, testRuns, type Capture, type TestItem, type TestStep } from "@operations/core";
import { and, asc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { getDb } from "../db";
import { CLUB_CHANNELS, fetchChannelMessages, saveMessagesAsCaptures } from "../discord";
import { CLUB_HANDBOOK } from "./handbook";
import { chat, llmConfig, UnknownCostError, type ChatMessage, type ChatResult } from "./llm";
import { runTool, TOOL_DEFS, type ToolContext } from "./tools";

const TZ = "America/New_York";
/** Earlier messages shown as context with each day's new ones. */
const CONTEXT_MESSAGES = 20;
/** Model calls allowed per day batch. */
const MAX_STEPS_PER_BATCH = 8;
/** A run stops once it has cost this much (USD). A normal week should cost far less. */
const MAX_RUN_COST = 0.5;

const SYSTEM_PROMPT = `You are the operations agent for Thinking Machines, the AI club at NC State. You keep the club organized so officers can focus on ideas and their normal work.

You own the club's task list, calendar, and memory. Officers don't approve your work: what you create simply appears for everyone, so be accurate. Officers can delete anything you get wrong.

You read the club's Discord one day at a time. For each day:
- Create a task when someone needs to do something for the club (asked, volunteered, or clearly implied). Give it a role, an assignee if a specific person owns it, and a due date.
- If no date is given, work is due at the next officer meeting (Tuesday). Use the dates in the day header; don't compute weekdays yourself.
- Create an event for anything happening on a specific date (meetings, speakers, tabling, deadlines, registration windows).
- Remember durable facts that aren't tasks or events: decisions, contacts, how something works, preferences.
- Before creating anything, check the current items. If it already exists, update it instead (new details, new owner, new date, or mark a task done when someone says it's handled). Never create duplicates.
- Delete an item if it was cancelled or you got it wrong.
- Most chatter needs nothing. If a day has nothing worth recording, make no tool calls and reply "nothing".
- Make all the tool calls you need in one reply rather than one at a time.
- Every tool call must cite the message refs (m12...) it's based on.

When you're done with the day, reply with one short line summarizing what you did.

Club handbook:
${CLUB_HANDBOOK}`;

// ---------------------------------------------------------------------------------------------
// Dates (Eastern time)
// ---------------------------------------------------------------------------------------------

const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d); // YYYY-MM-DD
const weekday = (key: string) => new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
function addDays(key: string, n: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** Next date after `key` that falls on `dow` (0 = Sunday). */
function nextWeekday(key: string, dow: number) {
  const cur = new Date(`${key}T12:00:00Z`).getUTCDay();
  return addDays(key, ((dow - cur + 7) % 7) || 7);
}
/** Start of a YYYY-MM-DD day in Eastern time, as an instant (handles DST by checking both offsets). */
function easternMidnight(key: string) {
  for (const offset of ["-05:00", "-04:00"]) {
    const d = new Date(`${key}T00:00:00${offset}`);
    if (dayKey(d) === key && dayKey(new Date(d.getTime() - 1)) !== key) return d;
  }
  return new Date(`${key}T05:00:00Z`);
}
const timeLabel = (d: Date) => d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });

// ---------------------------------------------------------------------------------------------
// Prompt pieces
// ---------------------------------------------------------------------------------------------

function formatMessage(ref: string, c: Capture) {
  const when = c.postedAt ? `${weekday(dayKey(c.postedAt)).slice(0, 3)} ${timeLabel(c.postedAt)}` : "";
  return `${ref} ${c.context ?? ""} ${c.author ?? "?"} (${when}): ${c.text}`;
}

function formatItem(i: TestItem) {
  const bits = [
    i.role && `role ${i.role}`,
    i.assignee && `assignee ${i.assignee}`,
    i.date && (i.kind === "task" ? `due ${i.date}` : `on ${i.date}`),
    i.startTime && `${i.startTime}${i.endTime ? `-${i.endTime}` : ""}`,
    i.location && `at ${i.location}`,
    i.done && "DONE",
  ].filter(Boolean);
  return `${i.ref} [${i.kind}] ${i.title}${bits.length ? ` (${bits.join(", ")})` : ""}${i.notes ? ` | notes: ${i.notes.replace(/\n/g, " ")}` : ""}`;
}

async function snapshot(runId: string, today: string) {
  const items = await getDb()
    .select()
    .from(testItems)
    .where(and(eq(testItems.runId, runId), isNull(testItems.deletedAt)))
    .orderBy(asc(testItems.createdAt));
  // Open tasks, upcoming events (and the past week, so it can update them), all memories.
  const weekAgo = addDays(today, -7);
  const shown = items.filter((i) =>
    i.kind === "task" ? !i.done : i.kind === "event" ? !i.date || i.date >= weekAgo : true,
  );
  return shown.length ? shown.map(formatItem).join("\n") : "(none yet)";
}

async function officerList() {
  const rows = await getDb().select().from(officers).where(eq(officers.active, true));
  if (!rows.length) return "(no officers recorded yet)";
  return rows.map((o) => `- ${o.name}${o.roles.length ? ` (${o.roles.join(", ")})` : ""}`).join("\n");
}

// ---------------------------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------------------------

/** Starts a run, or returns null if one is already going. Only one at a time, so a repeated submit can't pay twice. */
export async function createTestRun(opts: { channelIds: string[]; fromDate: string; toDate: string; officerId: string }) {
  const model = llmConfig().model;
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('test_runs:start'))`);
    const [active] = await tx.select({ id: testRuns.id }).from(testRuns).where(eq(testRuns.status, "running")).limit(1);
    if (active) return null;
    const [run] = await tx
      .insert(testRuns)
      .values({ model, channelIds: opts.channelIds, fromDate: opts.fromDate, toDate: opts.toDate, createdById: opts.officerId })
      .returning();
    return run!;
  });
}

/** The runner checks this before every model call. Also clears a run whose server died midway. */
export async function stopTestRun(runId: string) {
  await getDb()
    .update(testRuns)
    .set({ status: "failed", error: "Stopped", finishedAt: new Date() })
    .where(and(eq(testRuns.id, runId), eq(testRuns.status, "running")));
}

async function isRunning(runId: string) {
  const [run] = await getDb().select({ status: testRuns.status }).from(testRuns).where(eq(testRuns.id, runId));
  return run?.status === "running";
}

async function appendStep(runId: string, step: TestStep) {
  await getDb()
    .update(testRuns)
    .set({ steps: sql`${testRuns.steps} || ${JSON.stringify([step])}::jsonb` })
    .where(eq(testRuns.id, runId));
}

/** Imports the messages, then feeds them to the agent one Eastern-time day at a time. */
export async function executeTestRun(runId: string) {
  const db = getDb();
  const [run] = await db.select().from(testRuns).where(eq(testRuns.id, runId));
  if (!run) return;
  // Cost becomes undefined if any call has no reported cost, so a total is never silently too low.
  const total: { input: number; output: number; cachedInput: number; cost?: number } = { input: 0, output: 0, cachedInput: 0, cost: 0 };
  try {
    const from = easternMidnight(run.fromDate);
    const to = easternMidnight(addDays(run.toDate, 1));

    // 1. Import from Discord (saved as captures, so sources can be shown on hover).
    const fetched = (await Promise.all(run.channelIds.map((id) => fetchChannelMessages(id, from, to)))).flat();
    await saveMessagesAsCaptures(fetched);
    const msgs = await db
      .select()
      .from(captures)
      .where(and(inArray(captures.channelId, run.channelIds), gte(captures.postedAt, from), lt(captures.postedAt, to)))
      .orderBy(asc(captures.postedAt));

    // Stable refs for the whole run: m1, m2, ... in posting order.
    const refs = msgs.map((c, i) => ({ ref: `m${i + 1}`, capture: c }));
    const byDay = new Map<string, typeof refs>();
    for (const r of refs) {
      const k = dayKey(r.capture.postedAt ?? r.capture.createdAt);
      byDay.set(k, [...(byDay.get(k) ?? []), r]);
    }
    await db.update(testRuns).set({ messageCount: Object.fromEntries([...byDay].map(([k, v]) => [k, v.length])) }).where(eq(testRuns.id, runId));

    const team = await officerList();
    const seen: typeof refs = [];

    // 2. One batch per day that has messages.
    for (const [day, dayRefs] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
      const ctx: ToolContext = {
        runId,
        batch: day,
        refToCapture: new Map([...seen, ...dayRefs].map((r) => [r.ref, r.capture.id])),
      };
      const earlier = seen.slice(-CONTEXT_MESSAGES);
      const nextTue = nextWeekday(day, 2);
      const nextThu = nextWeekday(day, 4);
      const header = [
        `Today is ${weekday(day)} ${day}.`,
        weekday(day) === "Tuesday" ? `Today is an officer meeting day. The following officer meeting is ${nextTue}.` : `Next officer meeting (Tuesday, when work is due): ${nextTue}.`,
        `Next general meeting (Thursday): ${weekday(day) === "Thursday" ? `today, then ${nextThu}` : nextThu}.`,
      ].join("\n");
      const user = [
        header,
        `\nOfficers:\n${team}`,
        `\nCurrent items:\n${await snapshot(runId, day)}`,
        earlier.length ? `\nEarlier messages (already handled, for context only):\n${earlier.map((r) => formatMessage(r.ref, r.capture)).join("\n")}` : "",
        `\nNew messages today:\n${dayRefs.map((r) => formatMessage(r.ref, r.capture)).join("\n")}`,
      ].join("\n");

      const messages: ChatMessage[] = [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: user },
      ];
      await appendStep(runId, { batch: day, text: `Input (${dayRefs.length} new messages):\n${user}` });

      for (let step = 0; step < MAX_STEPS_PER_BATCH; step++) {
        if (!(await isRunning(runId))) {
          await db.update(testRuns).set({ usage: total }).where(eq(testRuns.id, runId));
          return;
        }
        if ((total.cost ?? 0) >= MAX_RUN_COST) throw new Error(`Stopped: this run reached its $${MAX_RUN_COST.toFixed(2)} limit`);
        let res: ChatResult;
        try {
          res = await chat(messages, TOOL_DEFS, runId);
        } catch (e) {
          if (e instanceof UnknownCostError) {
            total.cost = undefined;
            await appendStep(runId, { batch: day, error: e.message, usage: { input: 0, output: 0 } });
          }
          throw e;
        }
        total.input += res.usage.input;
        total.output += res.usage.output;
        total.cachedInput += res.usage.cachedInput;
        total.cost = total.cost === undefined || res.usage.cost === undefined ? undefined : total.cost + res.usage.cost;
        const calls = res.message.tool_calls ?? [];
        const results: NonNullable<TestStep["toolCalls"]> = [];
        messages.push({
          role: "assistant",
          content: res.message.content ?? null,
          ...(calls.length ? { tool_calls: calls } : {}),
          ...(res.message.reasoning_details
            ? { reasoning_details: res.message.reasoning_details }
            : res.message.reasoning_content
              ? { reasoning_content: res.message.reasoning_content }
              : {}),
        });
        try {
          for (const call of calls) {
            const { args, result } = await runTool(call.function.name, call.function.arguments, ctx);
            results.push({ name: call.function.name, args, result });
            messages.push({ role: "tool", tool_call_id: call.id, content: result });
          }
        } finally {
          // The call is already paid for, so log it even if a tool crashed.
          await appendStep(runId, {
            batch: day,
            text: res.message.content ?? undefined,
            reasoning: res.message.reasoning_content,
            toolCalls: results.length ? results : undefined,
            usage: res.usage,
            error: res.finishReason === "length" ? "Reply was cut off at the token limit" : undefined,
          });
        }
        if (!calls.length) break;
        if (step === MAX_STEPS_PER_BATCH - 1) await appendStep(runId, { batch: day, error: `Stopped after ${MAX_STEPS_PER_BATCH} steps` });
      }
      seen.push(...dayRefs);
      await db.update(testRuns).set({ usage: total }).where(eq(testRuns.id, runId));
    }

    // Leave the status alone if it was stopped during the last call.
    await db
      .update(testRuns)
      .set({ status: "done", usage: total, finishedAt: new Date() })
      .where(and(eq(testRuns.id, runId), eq(testRuns.status, "running")));
  } catch (e) {
    await db
      .update(testRuns)
      .set({ status: "failed", usage: total, error: e instanceof Error ? e.message : String(e), finishedAt: new Date() })
      .where(eq(testRuns.id, runId));
  }
}

export { CLUB_CHANNELS };
