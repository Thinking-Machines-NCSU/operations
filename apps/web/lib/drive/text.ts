// Pure text helpers for club docs: split into sections, leave out private ones, compare versions.

export type Section = { heading: string; text: string };

// Keep these patterns the same as in integrations/drive-sync/Code.gs. The script filters before anything
// leaves Google; this second pass covers an out-of-date script.
const PRIVATE_HEADING =
  /\b(access|log-?ins?|sign-?ins?|credentials?|passwords?|accounts?|billing|payments?|bank(ing)?|secrets?|api keys?|2fa|recovery|supabase|vercel|repository|social media|instagram|linkedin)\b/i;
const PRIVATE_WORDS = /\b(passwords?|passwd|pwd|passcode|cvv|api[ _-]?key|secret key|recovery code|routing number|account number)\b|\b(pass|pw|pin|username|user|login)\s*[:=]/i;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;
const PRIVATE_KEYS = /\b(sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bsb_secret_\w+|\beyJ[\w-]{20,}|\bAIza[\w-]{30,}/;

const MAX_SECTION = 3000;

export const plain = (s: string) => s.replace(/\\([^\w\s])/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`#]+/g, "").trim();
export const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** Heading on this line, if any. Planning docs mostly use bold lines and table titles instead of real headings. */
function headingAt(line: string, next: string | undefined): { level: number; title: string } | null {
  const t = line.trim();
  const h = /^(#{1,6})\s+(.+)$/.exec(t);
  if (h) return { level: h[1]!.length, title: plain(h[2]!) };
  if (/^\*\*[^*]+\*\*\s*:?$/.test(t) && t.length < 90) {
    const title = plain(t).replace(/:$/, "");
    // "Monday" belongs to the bold title above it ("Talha Schedule").
    return { level: /^(mon|tues|wednes|thurs|fri|satur|sun)day$/i.test(title) ? 8 : 7, title };
  }
  if (t.startsWith("|") && /^\|[\s:|-]+\|$/.test(next?.trim() ?? "")) {
    const filled = cells(t).filter(Boolean);
    if (filled.length === 1) return { level: 7, title: plain(filled[0]!) };
  }
  return null;
}

/**
 * Splits a doc by heading and drops private sections, including everything nested under a private heading.
 * Slides have no headings, so there only the private paragraphs are dropped.
 */
export function splitSections(markdown: string, slides = false): Section[] {
  if (slides) markdown = markdown.split(/\n\s*\n/).filter((p) => !isPrivate(p)).join("\n\n");
  // Images are exported as huge base64 blobs.
  const lines = markdown.replace(/\r/g, "").replace(/^\[image\d+\]:.*$/gm, "").replace(/!\[[^\]]*\]\[image\d+\]/g, "").split("\n");
  const raw: { path: string[]; lines: string[] }[] = [];
  let stack: { level: number; title: string }[] = [];
  let current = { path: [] as string[], lines: [] as string[] };
  raw.push(current);
  lines.forEach((line, i) => {
    const h = headingAt(line, lines[i + 1]);
    if (h?.title) {
      stack = [...stack.filter((s) => s.level < h.level), h];
      current = { path: stack.map((s) => s.title), lines: line.trim().startsWith("|") ? [line] : [] };
      raw.push(current);
    } else current.lines.push(line);
  });

  const out: Section[] = [];
  for (const s of raw) {
    const text = s.lines.join("\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
    if (!text) continue;
    if (s.path.some((p) => PRIVATE_HEADING.test(p)) || isPrivate([...s.path, text].join("\n"))) continue;
    const heading = s.path.join(" > ");
    let part = "";
    let n = 1;
    const push = () => {
      if (part.trim()) out.push({ heading: n === 1 ? heading : `${heading} (part ${n})`, text: part.trim() });
      n++;
      part = "";
    };
    for (const line of text.split("\n").flatMap((l) => l.match(new RegExp(`[^]{1,${MAX_SECTION}}`, "g")) ?? [""])) {
      if (part && part.length + line.length > MAX_SECTION) push();
      part += `${line}\n`;
    }
    push();
  }
  return out;
}

/** Links are skipped when looking for card numbers, since doc links contain long ids. */
export const isPrivate = (text: string) =>
  PRIVATE_WORDS.test(text) || PRIVATE_KEYS.test(text) || CARD_NUMBER.test(text.replace(/https?:\/\/[^\s)]+/g, ""));

/** Same meaning → same key. Ignores spacing, punctuation, case and styling, but not checkboxes or strikethrough. */
function lineKey(line: string) {
  const checked = /^\s*[-*]\s*\[x\]/i.test(line) ? "x" : "";
  const struck = /~~[^~]+~~/.test(line) ? "s" : "";
  const words = plain(line.replace(/^\s*[-*]\s*\[[ x]\]/i, "")).toLowerCase().replace(/[^\p{L}\p{N}$%/:.]+/gu, " ").replace(/[.:]+(?=\s|$)/g, "").trim();
  return words ? `${checked}${struck}|${words}` : "";
}

/** Starts the part of a change that shows sections as they read now. */
const NOW_MARKER = "\n\nBackground only, not new (how these sections read now; create nothing from this part):\n";
/** Just the added and removed lines, for places that don't need the surrounding text. */
export const changesOnly = (text: string) => text.split(NOW_MARKER)[0]!;

/** Words of a line, ignoring styling and whether it's checked off. */
const wordsOf = (line: string) => lineKey(line).split("|").slice(1).join("|");

/** Lines a change removed or added, as comparable words → the line itself. */
export function changedLines(text: string, sign: "+" | "-") {
  const out = new Map<string, string>();
  for (const l of changesOnly(text).split("\n")) if (l.startsWith(`${sign} `)) { const w = wordsOf(l.slice(2)); if (w) out.set(w, l.slice(2)); }
  return out;
}
export const lineWords = (text: string) => new Set(text.split("\n").map(wordsOf).filter(Boolean));

/**
 * What changed between two versions: "+ added" and "- removed" lines under their headings, then the changed sections
 * in full as they read now. Never shortened: a missing line could be the one a task depends on. Null if nothing changed.
 */
export function describeChanges(before: Section[], after: Section[]): string | null {
  const count = (sections: Section[]) => {
    const m = new Map<string, number>();
    for (const s of sections) for (const l of s.text.split("\n")) { const k = lineKey(l); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
    return m;
  };
  const only = (sections: Section[], other: Map<string, number>, sign: string) => {
    const left = new Map(other);
    const groups = new Map<string, string[]>();
    for (const s of sections) for (const l of s.text.split("\n")) {
      const k = lineKey(l);
      if (!k) continue;
      const n = left.get(k) ?? 0;
      if (n > 0) left.set(k, n - 1);
      else groups.set(s.heading, [...(groups.get(s.heading) ?? []), `${sign} ${l.trim()}`]);
    }
    return groups;
  };
  const added = only(after, count(before), "+");
  const removed = only(before, count(after), "-");
  const headings = [...new Set([...removed.keys(), ...added.keys()])];
  if (!headings.length) return null;
  const stillThere = new Set(after.map((s) => s.heading));
  const changes = headings
    .map((h) => [`[${h || "Top of doc"}]${stillThere.has(h) ? "" : " (whole section removed)"}`, ...(removed.get(h) ?? []), ...(added.get(h) ?? [])].join("\n"))
    .join("\n");
  // A section that's entirely new is already shown line by line.
  const context = after.filter((s) => {
    const lines = s.text.split("\n").filter((l) => lineKey(l)).length;
    return headings.includes(s.heading) && (added.get(s.heading)?.length ?? 0) < lines;
  });
  return changes + (context.length ? NOW_MARKER + context.map((s) => `[${s.heading || "Top of doc"}]\n${s.text}`).join("\n\n") : "");
}
