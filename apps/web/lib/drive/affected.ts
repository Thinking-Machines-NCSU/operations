import type { Capture, ClubItem } from "@operations/core";
import { changedLines, lineWords } from "./text";

/** Words worth matching on: names, topics and dates, not "for" or "the". */
const keywords = (s: string) => new Set((s.toLowerCase().match(/[\p{L}\p{N}/]+/gu) ?? []).filter((w) => w.length > 3 || /\d/.test(w)));

/** One update can lead to many items, so pick the ones that share the most words with the line. */
function closest<T extends { item: ClubItem }>(line: string, candidates: T[]): T[] {
  if (candidates.length < 2) return candidates;
  const words = keywords(line);
  const scored = candidates.map((c) => {
    const mine = keywords(`${c.item.title} ${c.item.assignee ?? ""}`);
    return { c, score: [...words].filter((w) => mine.has(w)).length };
  });
  const best = Math.max(...scored.map((s) => s.score));
  return best > 0 ? scored.filter((s) => s.score === best).map((s) => s.c) : [];
}

/**
 * Says which items a Drive change may affect: the ones that came from a line it removed, or from a file that was
 * deleted. `sources` are the captures those items cite. Works even if the item was worded differently from the doc.
 */
export function affectedItems(change: Capture, items: ClubItem[], sources: Map<string, Capture>): string[] {
  if (change.source !== "google_drive" || !change.url) return [];
  const fromFile = items
    .filter((i) => !i.deletedAt)
    .map((item) => ({
      item,
      cited: item.sourceIds.flatMap((id) => sources.get(id) ?? []).filter((c) => c.id !== change.id && c.source === "google_drive" && c.url === change.url),
    }))
    .filter((x) => x.cited.length);
  const label = (i: ClubItem) => `${i.ref}${i.done ? " (done)" : ""}`;
  if (change.text.startsWith("File deleted")) return fromFile.length ? [`Items that came from this file: ${fromFile.map((x) => label(x.item)).join(", ")}`] : [];

  const out: string[] = [];
  for (const [words, line] of changedLines(change.text, "-")) {
    const hit = closest(
      line,
      fromFile.filter(({ cited }) => cited.some((c) => (c.externalRef?.startsWith("section:") ? lineWords(c.text) : changedLines(c.text, "+")).has(words))),
    );
    if (hit.length) out.push(`Removed line "${line}" was a source of ${hit.map((x) => label(x.item)).join(", ")}`);
  }
  return out;
}
