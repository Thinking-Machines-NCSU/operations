import "server-only";
import { attachDatabasePool } from "@vercel/functions";
import { schema, type OpsDb } from "@operations/core";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "./env";

// One pool per server instance; reused across hot reloads in dev.
const g = globalThis as unknown as { __opsSql?: ReturnType<typeof postgres> };

export function getDb(): OpsDb {
  // DATABASE_URL must be Supabase's *session* pooler (port 5432). Through the transaction pooler
  // (port 6543), postgres.js queries that queue behind a busy connection never complete, and the
  // request hangs until the function times out. Session mode pins a connection per client, so keep
  // the pool small and release idle ones.
  if (!g.__opsSql) {
    g.__opsSql = postgres(env.databaseUrl, { prepare: false, max: 4, idle_timeout: 5, max_lifetime: 60 * 30 });
    // Vercel freezes a server between requests, and a frozen one never lets go of its connections: enough of those
    // (each release leaves some) and the database refuses everyone. This keeps it awake until they're closed.
    attachDatabasePool(g.__opsSql);
  }
  return drizzle(g.__opsSql, { schema });
}
