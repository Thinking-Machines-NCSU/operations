import "server-only";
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
  g.__opsSql ??= postgres(env.databaseUrl, { prepare: false, max: 4, idle_timeout: 20, max_lifetime: 60 * 30 });
  return drizzle(g.__opsSql, { schema });
}
