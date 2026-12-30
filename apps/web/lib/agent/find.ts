import "server-only";
import type { FoundLine, RankedSearch, RunSearch, SearchLog, SearchMode, SearchOptions } from "@operations/core";
import { findRelated, findTogether, type DocDates } from "./together";
import { excerpt, lookup, lookupLoosely, type Hit } from "./lookup";
import { lookupByMeaning } from "./meaning";
import type { ToolContext } from "./tools";

/** How a run searches. When two runs are being compared, each search is done both ways and logged. */
export type Finder = { mode: RunSearch; compare: boolean; log: SearchLog[]; ranked: RankedSearch[]; docDates?: Promise<DocDates>; meaningDown?: boolean; paid: (cost: number) => void };

export const wordsOnly = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];

const RESULTS = 6;
/** How strong a match must be for the automatic "possibly related" lines. "It looks good" matches plenty of messages,
 * but only on everyday words. */
export const RELATED = { score: 5, rarity: 4.5, meaning: 0.45 };
/** Below this, texts have little to do with each other. */
export const MIN_MEANING = 0.2;

async function run(mode: SearchMode, kind: SearchLog["kind"], text: string, ctx: ToolContext): Promise<Hit[]> {
  if (mode === "words") {
    return kind === "search" ? lookupLoosely(text, ctx, RESULTS)
      : (await lookup(text, ctx, 20)).filter((h) => h.score >= RELATED.score && h.rarest >= RELATED.rarity && h.words.length >= 2);
  }
  const hits = await lookupByMeaning(text, ctx, kind === "search" ? RESULTS : 20, kind === "search" ? MIN_MEANING : RELATED.meaning, ctx.finder.paid);
  // Only to choose which part of a long text to show.
  return hits.map((h) => ({ ...h, words: kind === "search" ? wordsOnly(text) : [] }));
}

export function line(h: Hit, ctx: ToolContext): FoundLine {
  const score = Math.round(h.score * 100) / 100;
  if (h.kind === "doc") return { id: h.doc.section.id, label: `${h.doc.file.name} › ${h.doc.section.heading}`, text: excerpt(h.doc.section.text, h.words, 160), score };
  if (h.kind === "item") return { id: `${h.item.kind}:${h.item.title}`, label: h.item.kind, text: h.item.title, score };
  const m = ctx.timeline.find((t) => t.capture.id === h.captureId)?.capture;
  return { id: h.captureId, label: m ? `${m.author ?? "Someone"}, ${m.context ?? "message"}, ${m.postedAt!.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" })}` : "message", text: m ? excerpt(m.text, h.words, 160) : "", score };
}

export async function find(kind: SearchLog["kind"], text: string, ctx: ToolContext, options: SearchOptions = {}): Promise<Hit[]> {
  const { mode, compare, log } = ctx.finder;
  if (mode === "combined") return kind === "search" ? findTogether(text, options, ctx) : findRelated(text, ctx);
  if (!compare) return run(mode, kind, text, ctx);
  const [words, meaning] = await Promise.all([run("words", kind, text, ctx), run("meaning", kind, text, ctx)]);
  const lines = (hits: Hit[]) => hits.slice(0, RESULTS).map((h) => line(h, ctx));
  if (kind === "search" || words.length || meaning.length) log.push({ kind, text: text.slice(0, 300), words: lines(words), meaning: lines(meaning) });
  return mode === "words" ? words : meaning;
}
