import "server-only";
import { captures, clubItems, driveFiles, driveSections, embeddings } from "@operations/core";
import { eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db";
import { removeSecrets } from "../private";
import { among, ownedBy, visibleFiles, withContent, type Hit, type Scope } from "./lookup";
import { textAt } from "../drive/versions";

// Vector search: finds things that mean the same, even in different words. A small model turns each text into 1,536
// numbers, and texts with similar numbers mean similar things. The numbers are kept in Postgres (pgvector).

const MODEL = "openai/text-embedding-3-small";
/** Texts per request, and requests at once. */
const BATCH = 64, AT_ONCE = 4;
/** The model reads about 8,000 tokens at most. */
const MAX_TEXT = 8000;
/** Stops before reading far more than the club has: about 10 cents' worth. */
const MAX_TOTAL = 20_000_000;

async function embed(texts: string[]): Promise<{ vectors: number[][]; cost: number }> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch("https://openrouter.ai/api/v1/embeddings", {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: MODEL, input: texts }), cache: "no-store", signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) throw new Error(`OpenRouter embeddings ${res.status}: ${(await res.text()).slice(0, 200)}`);
      const body = (await res.json()) as { data?: { index: number; embedding: number[] }[]; usage?: { cost?: number; total_tokens?: number } };
      const vectors = [...(body.data ?? [])].sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (vectors.length !== texts.length || vectors.some((v) => v?.length !== 1536)) throw new Error("OpenRouter embeddings: the reply doesn't match what was sent");
      // If it doesn't say, the list price: $0.02 per million tokens.
      return { vectors, cost: body.usage?.cost ?? ((body.usage?.total_tokens ?? 0) * 0.02) / 1e6 };
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
}

/** Everything that can be searched, as the text that gets turned into numbers. */
function passages(scope: Scope) {
  const channels = sql.join(scope.channelIds.map((c) => sql`${c}`), sql`, `);
  return sql`
    select kind, id, same, text, md5(${MODEL}::text || text) as hash from (
      select 'doc' as kind, ${driveSections.id} as id, md5(${driveSections.text}) as same, ${driveFiles.name} || ' > ' || ${driveSections.heading} || E'\\n' || ${driveSections.text} as text
      from ${driveSections} join ${driveFiles} on ${driveFiles.id} = ${driveSections.fileId}
      where ${visibleFiles(scope.at)} and ${textAt(scope.at)}
      union all
      select 'message', ${captures.id}, ${captures.id}::text, coalesce(${captures.author} || ': ', '') || ${captures.text}
      from ${captures}
      where ${captures.channelId} in (${channels}) and ${captures.postedAt} < ${scope.at.toISOString()}::timestamptz and ${captures.postedAt} >= ${scope.since.toISOString()}::timestamptz
      union all
      select 'item', ${clubItems.id}, ${clubItems.id}::text, ${clubItems.title} || coalesce(' (' || ${clubItems.assignee} || ')', '') || coalesce(E'\\n' || ${clubItems.notes}, '')
      from ${clubItems}
      where ${ownedBy(scope.runId)} and ${isNull(clubItems.deletedAt)}
    ) everything`;
}

/** Works out the numbers for anything new or edited. Returns what it cost. */
export async function embedMissing(scope: Scope): Promise<number> {
  const db = getDb();
  const missing = (await db.execute(sql`
    select distinct on (p.hash) p.hash, p.text from (${passages(scope)}) p left join ${embeddings} on ${embeddings.hash} = p.hash where ${embeddings.hash} is null
  `)) as unknown as { hash: string; text: string }[];
  if (missing.reduce((n, m) => n + Math.min(m.text.length, MAX_TEXT), 0) > MAX_TOTAL) throw new Error("There's far more text than expected, so vector search stopped before paying for it");
  const groups = Array.from({ length: Math.ceil(missing.length / BATCH) }, (_, i) => missing.slice(i * BATCH, (i + 1) * BATCH));
  let cost = 0;
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let group = groups.shift(); group; group = groups.shift()) {
      const res = await embed(group.map((m) => removeSecrets(m.text).slice(0, MAX_TEXT).trim() || "(empty)"));
      cost += res.cost;
      await db.insert(embeddings).values(group.map((m, i) => ({ hash: m.hash, embedding: res.vectors[i]! }))).onConflictDoNothing();
    }
  }));
  return cost;
}

/** The closest matches in meaning. `score` is how close: 1 is the same, and unrelated texts are usually under 0.2. */
export async function lookupByMeaning(text: string, scope: Scope, limit: number, atLeast: number, paid: (cost: number) => void): Promise<Hit[]> {
  const near = await meaningOf(text, scope, paid);
  return near ? closest(near, scope, limit, atLeast) : [];
}

/** The numbers for a search, after making sure everything it could find has some too. */
export async function meaningOf(text: string, scope: Scope, paid: (cost: number) => void) {
  const asked = removeSecrets(text).slice(0, MAX_TEXT).trim();
  if (!asked) return null;
  const [missing, query] = await Promise.all([embedMissing(scope), embed([asked])]);
  paid(missing + query.cost);
  return query.vectors[0]!;
}

export async function closest(vector: number[], scope: Scope, limit: number, atLeast: number, only?: string[]): Promise<Hit[]> {
  const near = JSON.stringify(vector);
  const rows = (await getDb().execute(sql`
    with scored as (
      select p.kind, p.id, p.same, (1 - (${embeddings.embedding} <=> ${near}::vector))::float8 as score
      from (${passages(scope)}) p join ${embeddings} on ${embeddings.hash} = p.hash
    ),
    -- Copied decks have the same text; keep one.
    distinct_text as (select distinct on (kind, same) * from scored where score >= ${atLeast}::float8 and ${among(only)} order by kind, same, score desc)
    select kind, id, score from distinct_text order by score desc, id limit ${limit}
  `)) as unknown as { kind: "doc" | "message" | "item"; id: string; score: number }[];
  return withContent(rows.map((r) => ({ ...r, words: [], rarest: 0 })));
}
