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

const plain = (s: string) => s.replace(/\\([^\w\s])/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`#]+/g, "").trim();
const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());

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

/** What changed between two versions, as "+ added" and "- removed" lines under their headings. Null if nothing did. */
export function describeChanges(before: Section[], after: Section[], limit = 3000): string | null {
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
      else groups.set(s.heading, [...(groups.get(s.heading) ?? []), `${sign} ${l.trim().slice(0, 600)}`]);
    }
    return groups;
  };
  const added = only(after, count(before), "+");
  const removed = only(before, count(after), "-");
  const headings = [...new Set([...added.keys(), ...removed.keys()])];
  if (!headings.length) return null;
  const text = headings.map((h) => [h && `[${h}]`, ...(removed.get(h) ?? []), ...(added.get(h) ?? [])].filter(Boolean).join("\n")).join("\n");
  return text.length > limit ? `${text.slice(0, limit)}\n… (more changes not shown)` : text;
}
