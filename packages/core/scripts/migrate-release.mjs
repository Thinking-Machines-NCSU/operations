// Brings the live database up to date during a release. With --check it only looks.
// The repo is public and so are its logs: never print the address or a raw database error, which can hold it.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const folder = fileURLToPath(new URL("../drizzle", import.meta.url));
const url = process.env.DATABASE_URL?.trim();
const stop = (why) => { console.log(`::error::${why}`); process.exit(1); };
if (!url) stop("The DATABASE_URL secret is missing.");
if (!/^postgres(ql)?:\/\/\S+$/.test(url)) stop("The DATABASE_URL secret isn't a postgres:// address. Paste only the address, without DATABASE_URL= or quotes.");

let sql;
try {
  sql = postgres(url, { max: 1, connect_timeout: 15, onnotice: () => {} });
  const { entries } = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, "utf8"));
  const waiting = async () => {
    const [{ found }] = await sql`select to_regclass('drizzle.__drizzle_migrations') is not null as found`;
    // The club's database has this. Without it, this is probably the wrong one.
    if (!found) stop("Connected, but this database has no record of past updates. Is it the club's?");
    const [{ last }] = await sql`select coalesce(max(created_at), 0)::text as last from drizzle.__drizzle_migrations`;
    return entries.filter((e) => e.when > Number(last)).map((e) => e.tag);
  };
  const before = await waiting();
  console.log(`::notice::${before.length ? `Updates waiting: ${before.join(", ")}` : `Database is up to date (${entries.length} updates).`}`);
  if (before.length && !process.argv.includes("--check")) {
    await migrate(drizzle(sql), { migrationsFolder: folder });
    if ((await waiting()).length) stop("Some updates weren't applied.");
    console.log("::notice::Updates applied.");
  }
} catch (e) {
  const code = String(e?.code ?? e?.cause?.code ?? "unknown");
  // The pooler uses one code for several problems. Only this script's own words are printed, never the message.
  const full = /max ?clients/i.test(`${e?.message} ${e?.cause?.message}`);
  const hint = full ? ": all of the database's connections are in use. Run this release again in a minute" : { "28P01": ": wrong password", ENETUNREACH: ": use Supabase's session pooler address (port 5432)", ENOTFOUND: ": the host in it doesn't exist", XX000: ": wrong user or project in the address", ERR_INVALID_URL: ": the address is malformed; special characters in the password must be encoded" }[code] ?? "";
  stop(`Database update failed (${/^\w{1,40}$/.test(code) ? code : "unknown"}${hint}). Run npm run db:migrate locally to see the full error.`);
} finally {
  await sql?.end({ timeout: 5 }).catch(() => {});
}
