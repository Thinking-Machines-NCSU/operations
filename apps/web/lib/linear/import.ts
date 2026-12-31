import "server-only";
import { captures, officers } from "@operations/core";
import { eq, sql } from "drizzle-orm";
import { getDb } from "../db";
import { removeSecrets } from "../private";

// The club's old Linear board, brought in from Linear's own CSV export so a replay can see each issue on the day it
// was made and the day it was finished. Nothing here talks to Linear.

export const LINEAR_CHANNEL = "linear";
/** An issue added and ticked off within this long was only written down afterwards. */
const AT_ONCE_MS = 60_000;

export class BadExport extends Error {}

/** Rows of a CSV as objects. Quoted cells can hold commas, line breaks and doubled quotes. */
export function readCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [[]];
  let cell = "", quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += c; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      rows.at(-1)!.push(cell);
      cell = "";
      if (c === "\n") rows.push([]);
    } else if (c !== "\r") cell += c;
  }
  if (quoted) throw new BadExport("The file ends in the middle of a cell, so it may be cut off.");
  if (cell || rows.at(-1)!.length) rows.at(-1)!.push(cell);
  const [head = [], ...body] = rows.filter((r) => r.length);
  return body.filter((r) => r.length > 1 || r[0]).map((r) => {
    if (r.length !== head.length) throw new BadExport("Some rows don't match the header, so the file may be damaged.");
    return Object.fromEntries(head.map((h, i) => [h, r[i]!]));
  });
}

type Entry = { ref: string; id: string; at: Date; author: string | null; text: string };

/** What happened to each issue of one team, as dated entries. */
export function entriesOf(rows: Record<string, string>[], team: string, nameOf: (who: string) => string): Entry[] {
  for (const column of ["ID", "Team", "Title", "Created", "Updated", "Completed", "Canceled"]) if (rows[0] && !(column in rows[0])) throw new BadExport(`This isn't a Linear export: it has no “${column}” column.`);
  return rows.filter((r) => r.Team === team).flatMap((r) => {
    const date = (column: string) => {
      if (!r[column]) return null;
      const d = new Date(r[column]);
      if (Number.isNaN(d.getTime())) throw new BadExport(`${r.ID} has a ${column} date that can't be read.`);
      return d;
    };
    const created = date("Created"), done = date("Completed"), canceled = date("Canceled"), updated = date("Updated");
    if (!r.ID || !created) throw new BadExport("An issue has no ID or no created date.");
    const id = r.ID, title = r.Title!.trim() || "(no title)";
    // An export only has the title as it is now. This column, added by hand, says what it was at first.
    const first = r["Original title"]?.trim() || title;
    const entry = (what: string, at: Date, text: string, author: string | null = null): Entry => ({ ref: `${id}:${what}`, id, at, author, text: removeSecrets(text) });
    const facts = [
      r.Assignee && `Assigned to ${nameOf(r.Assignee)}`, r.Priority && r.Priority !== "No priority" && `${r.Priority} priority`, r.Project && `Project: ${r.Project}`, r["Due Date"] && `Due ${r["Due Date"].slice(0, 10)}`,
    ].filter(Boolean).join(". ");
    const already = done && Math.abs(done.getTime() - created.getTime()) < AT_ONCE_MS;
    return [
      entry("created", created, [`${already ? "Added to the board, already done" : "Added to the board"}: ${first}`, facts, r.Description?.trim()].filter(Boolean).join("\n"), r.Creator ? nameOf(r.Creator) : null),
      ...(first !== title && updated ? [entry("renamed", updated, `Renamed on the board: “${first}” is now “${title}”`)] : []),
      ...(done && !already ? [entry("done", done, `Ticked off on the board: ${title}`)] : []),
      ...(canceled ? [entry("canceled", canceled, `Canceled on the board: ${title}`)] : []),
    ];
  });
}

/** Saves one team's issues. Doing it again with a newer or corrected file updates them. */
export async function importLinear(csv: string, team: string) {
  const db = getDb(), people = await db.select({ name: officers.name, email: officers.email }).from(officers);
  const nameOf = (who: string) => people.find((p) => p.email && p.email.toLowerCase() === who.toLowerCase())?.name ?? who.split("@")[0]!;
  const rows = readCsv(csv), entries = entriesOf(rows, team, nameOf);
  if (!entries.length) throw new BadExport(`No issues from “${team}” in that file. It has: ${[...new Set(rows.map((r) => r.Team))].filter(Boolean).join(", ") || "none"}.`);
  await db.insert(captures).values(entries.map((e) => ({
    source: "linear" as const, externalRef: e.ref, channelId: LINEAR_CHANNEL, author: e.author, context: `Linear ${e.id}`, text: e.text, postedAt: e.at, status: "done" as const,
  }))).onConflictDoUpdate({
    target: [captures.source, captures.externalRef],
    set: { author: sql`excluded.author`, text: sql`excluded.text`, postedAt: sql`excluded.posted_at` },
  });
}

export const linearEntries = () => getDb().select({ id: captures.id, author: captures.author, context: captures.context, text: captures.text, postedAt: captures.postedAt }).from(captures).where(eq(captures.source, "linear")).orderBy(captures.postedAt);
