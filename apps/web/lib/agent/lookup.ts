import "server-only";
import { captures, clubBriefs, clubItems, driveFiles, driveSections, type Capture, type ClubItem } from "@operations/core";
import { and, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "../db";
import type { DocHit } from "../drive/search";
import { changesOnly } from "../drive/text";

// Layer 4 of the agent's context: everything that isn't in the prompt. Plain word search in Postgres, no model calls.

/** `rarest` is how unusual the best matching word is: about 5 when 1 in 150 things mention it. */
export type Hit = { words: string[]; score: number; rarest: number } & (
  | { kind: "doc"; doc: DocHit }
  | { kind: "message"; captureId: string }
  | { kind: "item"; item: ClubItem }
);

/** The items or briefs of one test run, or the club's own when there's no run. */
export const ownedBy = (runId: string | null, table: typeof clubItems | typeof clubBriefs = clubItems) => (runId ? eq(table.runId, runId) : isNull(table.runId));

/** Cutting text can split an emoji in half, and Postgres refuses to save the halves. */
export const wellFormed = (s: string) => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\u0000/g, "");

/** Form responses hold members' names and answers. The agent never needs them. */
const searchableFile = and(isNull(driveFiles.removedAt), sql`${driveFiles.name} not ilike '%(responses)%'`);
export const visibleFiles = (at: Date) => and(searchableFile, lte(driveFiles.createdTime, at));

/**
 * The best matches for some text across docs, messages and items, as of `at`. Rare words count the most,
 * so "Lars" or "midtraining" outweighs "slides"; a word in a title counts double.
 */
export async function lookup(text: string, scope: { runId: string | null; channelIds: string[]; since: Date; at: Date }, limit: number): Promise<Hit[]> {
  const db = getDb();
  const channels = sql.join(scope.channelIds.map((c) => sql`${c}`), sql`, `);
  const at = sql`${scope.at.toISOString()}::timestamptz`;
  const rows = (await db.execute(sql`
    with corpus as materialized (
      select 'doc' as kind, ${driveSections.id} as id, md5(${driveSections.text}) as same, length(${driveSections.text}) as len,
        to_tsvector('english', ${driveFiles.name} || ' ' || ${driveSections.heading}) as title, ${driveSections.search} as body
      from ${driveSections} join ${driveFiles} on ${driveFiles.id} = ${driveSections.fileId}
      where ${visibleFiles(scope.at)}
      union all
      select 'message', ${captures.id}, ${captures.id}::text, length(${captures.text}),
        case when ${captures.source} = 'gmail' then to_tsvector('english', ${captures.context} || ' ' || ${captures.author}) else ''::tsvector end,
        to_tsvector('english', ${captures.text})
      from ${captures}
      where ${captures.channelId} in (${channels}) and ${captures.postedAt} < ${at} and ${captures.postedAt} >= ${scope.since.toISOString()}::timestamptz
      union all
      select 'item', ${clubItems.id}, ${clubItems.id}::text, length(${clubItems.title}), to_tsvector('english', ${clubItems.title}),
        to_tsvector('english', coalesce(${clubItems.notes}, '') || ' ' || coalesce(${clubItems.assignee}, ''))
      from ${clubItems}
      where ${ownedBy(scope.runId)} and ${clubItems.deletedAt} is null
    ),
    words as (select lexeme, quote_literal(lexeme)::tsquery as q from unnest(to_tsvector('english', ${text})) where length(lexeme) > 2),
    matches as (
      select c.kind, c.id, c.same, c.len, w.lexeme, c.title @@ w.q as in_title
      from corpus c join words w on c.body @@ w.q or c.title @@ w.q
    ),
    rarity as (select lexeme, ln((select count(*) from corpus)::numeric / count(*) + 1) as weight from matches group by lexeme),
    scored as (
      select m.kind, m.id, m.same, array_agg(m.lexeme order by r.weight desc) as words, max(r.weight)::float8 as rarest,
        (sum(r.weight * case when m.in_title then 2 else 1 end) / (1 + ln(1 + max(m.len) / 1000.0)))::float8 as score
      from matches m join rarity r using (lexeme) group by m.kind, m.id, m.same
    ),
    -- Copied decks have the same text; keep one.
    distinct_text as (select distinct on (kind, same) * from scored order by kind, same, score desc)
    select kind, id, words, rarest, score from distinct_text order by score desc, id limit ${limit}
  `)) as unknown as { kind: "doc" | "message" | "item"; id: string; words: string[]; rarest: number; score: number }[];

  const ids = (kind: string) => rows.filter((r) => r.kind === kind).map((r) => r.id);
  const docs = ids("doc").length
    ? await db
        .select({ file: driveFiles, section: { id: driveSections.id, fileId: driveSections.fileId, position: driveSections.position, heading: driveSections.heading, text: driveSections.text } })
        .from(driveSections)
        .innerJoin(driveFiles, eq(driveFiles.id, driveSections.fileId))
        .where(inArray(driveSections.id, ids("doc")))
    : [];
  const items = ids("item").length ? await db.select().from(clubItems).where(inArray(clubItems.id, ids("item"))) : [];
  return rows.flatMap((r): Hit[] => {
    const base = { words: r.words, score: r.score, rarest: r.rarest };
    if (r.kind === "message") return [{ ...base, kind: "message", captureId: r.id }];
    if (r.kind === "item") {
      const item = items.find((i) => i.id === r.id);
      return item ? [{ ...base, kind: "item", item }] : [];
    }
    const doc = docs.find((d) => d.section.id === r.id);
    return doc ? [{ ...base, kind: "doc", doc }] : [];
  });
}

/** Part of the text around the first matching word. */
export function excerpt(text: string, words: string[], length: number) {
  const flat = changesOnly(text).replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[|*#\\]+/g, " ").replace(/\s+/g, " ").trim();
  if (flat.length <= length) return flat;
  const lower = flat.toLowerCase();
  const first = Math.min(...words.map((w) => lower.indexOf(w)).filter((i) => i >= 0), flat.length);
  const start = first === flat.length ? 0 : Math.max(0, Math.min(first - length / 4, flat.length - length));
  return `${start > 0 ? "…" : ""}${wellFormed(flat.slice(start, start + length))}${start + length < flat.length ? "…" : ""}`;
}

export type { Capture };
