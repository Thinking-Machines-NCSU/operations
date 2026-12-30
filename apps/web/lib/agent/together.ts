import "server-only";
import { clubItems, driveFiles, driveSections, type RankedLine, type RankedSearch, type SearchOptions } from "@operations/core";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../db";
import { resolveDate } from "../drive/schedule";
import { findDays, nearest } from "./dates";
import { line, MIN_MEANING, RELATED, wordsOnly } from "./find";
import { lookup, lookupLoosely, ownedBy, type Hit } from "./lookup";
import { isOutside } from "./mail";
import { closest, meaningOf } from "./meaning";
import type { ToolContext } from "./tools";

// Both kinds of search together, with dates, types and order the agent can set. Logs everything either kind found and
// what became of it, so the results page can show what the agent never saw.

export const DEFAULT_LIMIT = 6, MAX_LIMIT = 15;
/** Taken from each kind of search before choosing. */
const POOL = 30;
/** Results from other days, still shown when the date was only in the query. */
const EXTRA = 2;
/** A result needs to be at least this strong next to the best match anywhere, by words or by meaning. Without it, a search
 * of just a few things, like tasks, returns whatever is there. */
const WEAK = { words: 0.35, meaning: 0.6 };
/** Stand-ins for "no start" and "no end". Far enough to include everything, and still normal dates a week either side. */
const EARLIEST = "1970-01-01", LATEST = "2999-12-31";
const LOGGED = 40;

type Type = NonNullable<SearchOptions["types"]>[number];
type Info = { type: Type; when?: string; fits: (from: string, to: string) => boolean };
/** Each doc section's own dates. They don't change during a run, so they're worked out once. */
export type DocDates = Map<string, { titled: string[]; mentioned: string[]; created: Date; modified: Date }>;

const dayOf = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const shift = (day: string, by: number) => new Date(Date.parse(`${day}T12:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const short = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;
const keyOf = (h: Hit) => (h.kind === "doc" ? h.doc.section.id : h.kind === "item" ? h.item.id : h.captureId);
const mentions = (text: string, near: Date) => findDays(text).days.map((d) => nearest(d, near));

async function readDocDates(): Promise<DocDates> {
  const rows = await getDb().select({ id: driveSections.id, heading: driveSections.heading, text: driveSections.text, file: { name: driveFiles.name, createdTime: driveFiles.createdTime, modifiedTime: driveFiles.modifiedTime } })
    .from(driveSections).innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId)).where(isNull(driveFiles.removedAt));
  return new Map(rows.map((r) => {
    const resolve = (text: string, title: boolean) => findDays(text, title).days.map((d) => resolveDate(d, r.file)).filter((d) => d !== null);
    const heading = resolve(r.heading, true);
    return [r.id, { titled: heading.length ? heading : resolve(r.file.name, true), mentioned: resolve(r.text, false), created: r.file.createdTime, modified: r.file.modifiedTime }];
  }));
}

/** What each thing is and which days it's about. */
async function describeAll(ctx: ToolContext) {
  const [docs, items] = await Promise.all([
    (ctx.finder.docDates ??= readDocDates()),
    getDb().select().from(clubItems).where(and(ownedBy(ctx.runId), isNull(clubItems.deletedAt))),
  ]);
  const out = new Map<string, Info>();
  for (const [id, d] of docs) {
    // Docs hold today's edits, even in a replay of an earlier week.
    const worked = [d.created, ...(d.modified <= ctx.at ? [d.modified] : [])].map(dayOf);
    out.set(id, {
      type: "docs", when: d.titled[0] ?? worked.at(-1),
      // Its own date decides. Without one: a date in the text, or being worked on that week.
      fits: (from, to) => (d.titled.length ? d.titled.some((x) => x >= from && x <= to) : d.mentioned.some((x) => x >= from && x <= to) || worked.some((x) => x >= shift(from, -7) && x <= shift(to, 1))),
    });
  }
  for (const i of items) {
    const made = /^\d{4}-\d{2}-\d{2}/.exec(i.createdInBatch ?? "")?.[0] ?? dayOf(i.createdAt);
    const days = [i.date ?? made, ...mentions(`${i.title} ${i.notes ?? ""}`, ctx.at)];
    out.set(i.id, { type: i.kind === "task" ? "tasks" : i.kind === "event" ? "events" : "memories", when: i.date ?? made, fits: (from, to) => days.some((x) => x >= from && x <= to) });
  }
  for (const { capture: c } of ctx.timeline) {
    const posted = dayOf(c.postedAt!);
    let days: string[] | undefined;
    out.set(c.id, {
      type: c.source === "google_drive" ? "docs" : c.source === "gmail" ? "email" : c.source === "github" ? "github" : "messages", when: posted,
      fits: (from, to) => (days ??= [posted, ...mentions(c.text, c.postedAt!)]).some((x) => x >= from && x <= to),
    });
  }
  return out;
}

/** The numbers for a search, or null if the service is down. Words still work then, so the run goes on without it. */
async function meaningIfUp(text: string, ctx: ToolContext) {
  if (ctx.finder.meaningDown) return null;
  try {
    return await meaningOf(text, ctx, ctx.finder.paid);
  } catch (e) {
    // It was already tried three times, so don't wait for it again on every search.
    ctx.finder.meaningDown = true;
    console.error("vector search failed", e instanceof Error ? e.message.slice(0, 200) : "unknown");
    return null;
  }
}

/** `strength` is the search's own score, which `score` (from the two places) leaves out. */
type Ranked = { hit: Hit; words?: number; meaning?: number; score: number; strength: { words?: number; meaning?: number } };
/** One list from both: what either kind puts near the top rises, and what both found rises most. */
function merge(words: Hit[], meaning: Hit[]): Ranked[] {
  const all = new Map<string, Ranked>();
  for (const [kind, hits] of [["words", words], ["meaning", meaning]] as const) hits.forEach((hit, i) => {
    const had = all.get(keyOf(hit)) ?? { hit, score: 0, strength: {} };
    all.set(keyOf(hit), { ...had, [kind]: i + 1, score: had.score + 1 / (60 + i + 1), strength: { ...had.strength, [kind]: hit.score } });
  });
  return [...all.values()].sort((a, b) => b.score - a.score);
}

const isHidden = (h: Hit, ctx: ToolContext) => {
  const c = h.kind === "message" && ctx.timeline.find((t) => t.capture.id === h.captureId)?.capture;
  return h.kind === "message" && (!c || (isOutside(ctx.mail.emails, c) && !ctx.mail.limited));
};
const textOf = (h: Hit) => (h.kind === "doc" ? h.doc.section.text : null);
const toLine = (r: Ranked, ctx: ToolContext, when: string | undefined, sent: boolean, why: string): RankedLine => {
  const l = line(r.hit, ctx);
  return { id: keyOf(r.hit), label: l.label, text: l.text, when: r.hit.kind === "message" ? undefined : when, words: r.words, meaning: r.meaning, sent, why };
};

export async function findTogether(query: string, options: SearchOptions, ctx: ToolContext): Promise<Hit[]> {
  const limit = Math.min(MAX_LIMIT, Math.max(1, options.limit ?? DEFAULT_LIMIT));
  const { days, rest } = findDays(query, true);
  // The date is handled below, so don't also match the "10" in "10/6".
  const text = /\p{L}{2,}/u.test(rest) ? rest : query;
  const written = days.map((d) => nearest(d, ctx.at)).sort();
  const strict = Boolean(options.from || options.to);
  const from = options.from ?? (strict ? EARLIEST : written[0]), to = options.to ?? (strict ? LATEST : written.at(-1));

  const [vector, info] = await Promise.all([meaningIfUp(text, ctx), describeAll(ctx)]);
  const rightType = (id: string) => !options.types?.length || options.types.includes(info.get(id)?.type as Type);
  const rightDate = (id: string) => !from || !to || Boolean(info.get(id)?.fits(from, to));
  const search = async (only?: string[]) => {
    const [words, meaning] = await Promise.all([lookupLoosely(text, ctx, POOL, only), vector ? closest(vector, ctx, POOL, MIN_MEANING, only) : []]);
    return merge(words, meaning.map((h) => ({ ...h, words: wordsOnly(text) })));
  };
  const narrowed = Boolean(options.types?.length || from);
  // Searched on their own too, so a good match isn't missed because 30 others came first.
  const [everything, fitting] = await Promise.all([search(), narrowed ? search([...info.keys()].filter((id) => rightType(id) && rightDate(id))) : null]);

  const top = (kind: "words" | "meaning") => Math.max(0, ...everything.map((r) => r.strength[kind] ?? 0));
  const best = { words: top("words"), meaning: top("meaning") };
  const isStrong = ({ strength: s }: Ranked) => (s.words ?? 0) > 0 && s.words! >= best.words * WEAK.words || (s.meaning ?? 0) > 0 && s.meaning! >= best.meaning * WEAK.meaning;

  const pool = new Map<string, Ranked>();
  for (const r of [...(fitting ?? []), ...everything]) if (!pool.has(keyOf(r.hit))) pool.set(keyOf(r.hit), r);
  const reasons = new Map<string, string>();
  const seenText = new Set<string>();
  const usable = [...pool.values()].filter((r) => {
    const id = keyOf(r.hit), same = textOf(r.hit);
    if (isHidden(r.hit, ctx)) reasons.set(id, "Email from outside, handled on its own");
    else if (same !== null && seenText.has(same)) reasons.set(id, "A copy of another result");
    else { if (same !== null) seenText.add(same); return true; }
    return false;
  });
  const when = (r: Ranked) => info.get(keyOf(r.hit))?.when;
  const asked = from && to ? (from === to ? short(from) : `${options.from || !strict ? short(from) : "any day"} to ${options.to || !strict ? short(to) : "any day"}`) : "";
  const typed = usable.filter((r) => rightType(keyOf(r.hit)) && isStrong(r));
  const fit = typed.filter((r) => rightDate(keyOf(r.hit)));
  for (const r of usable) {
    const id = keyOf(r.hit);
    if (!rightType(id)) reasons.set(id, `Not one of the types asked for (${options.types!.join(", ")})`);
    else if (!rightDate(id)) reasons.set(id, `Not about ${asked}${when(r) ? `: this is from ${short(when(r)!)}` : ""}`);
    else if (!isStrong(r)) reasons.set(id, "Too weak a match next to the best one");
  }

  let chosen = fit;
  if (options.order === "newest") {
    // Sorting everything would put barely related news first, so only the better matches are sorted.
    const better = fit.slice(0, Math.max(12, limit * 2));
    for (const r of fit.slice(better.length)) reasons.set(keyOf(r.hit), "Too weak a match to sort by date");
    chosen = better.sort((a, b) => (when(b) ?? "").localeCompare(when(a) ?? ""));
  }
  const cut = chosen.slice(limit);
  for (const r of cut) reasons.set(keyOf(r.hit), `Past the ${limit} it gets`);
  chosen = chosen.slice(0, limit);
  let note: string | undefined;
  const sentWhy = new Map(chosen.map((r) => [keyOf(r.hit), r.words && r.meaning ? "Found both ways" : r.words ? "Found by words" : "Found by meaning"]));
  if (narrowed && !chosen.length) {
    note = "Nothing matched with those dates or types. It may be somewhere else: search without them to look everywhere";
  }
  if (from && !strict && chosen.length < limit) {
    // A date in the query is a strong hint, not a rule.
    const extra = typed.filter((r) => !fit.includes(r)).slice(0, Math.min(EXTRA, limit - chosen.length));
    for (const r of extra) sentWhy.set(keyOf(r.hit), "A good match from another day");
    chosen = [...chosen, ...extra];
    if (chosen.length) note = undefined;
  }

  const sent = new Set(chosen.map((r) => keyOf(r.hit)));
  const lost = [...pool.values()].filter((r) => !sent.has(keyOf(r.hit))).sort((a, b) => b.score - a.score);
  ctx.finder.ranked.push({
    kind: "search", query: query.slice(0, 300), options: { ...options, limit }, note: [note ?? (from && !strict && `Read the date in it as ${asked}`), ctx.finder.meaningDown && "Vector search wasn't working, so this is by words only"].filter(Boolean).join(". ") || undefined,
    found: [...chosen.map((r) => toLine(r, ctx, when(r), true, sentWhy.get(keyOf(r.hit))!)), ...lost.map((r) => toLine(r, ctx, when(r), false, reasons.get(keyOf(r.hit)) ?? `Past the ${limit} it gets`))].slice(0, LOGGED),
  });
  return chosen.map((r) => r.hit);
}

/** Strong matches for new messages. `pointers` then says which of them it used. */
export async function findRelated(text: string, ctx: ToolContext): Promise<Hit[]> {
  const vector = await meaningIfUp(text, ctx);
  const [words, meaning] = await Promise.all([lookup(text, ctx, 20), vector ? closest(vector, ctx, 20, RELATED.meaning) : []]);
  const ranked = merge(words.filter((h) => h.score >= RELATED.score && h.rarest >= RELATED.rarity && h.words.length >= 2), meaning);
  if (ranked.length) ctx.finder.ranked.push({ kind: "related", query: text.slice(0, 300), options: {}, found: ranked.map((r) => toLine(r, ctx, undefined, false, "Only the best few are added")) });
  return ranked.map((r) => r.hit);
}

export function noteRelated(ctx: ToolContext, hit: Hit, sent: boolean, why: string) {
  const last: RankedSearch | undefined = ctx.finder.ranked.at(-1);
  const found = last?.kind === "related" && last.found.find((l) => l.id === keyOf(hit));
  if (found) Object.assign(found, { sent, why });
}
