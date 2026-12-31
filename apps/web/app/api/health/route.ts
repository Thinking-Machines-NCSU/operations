import { sql } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Confirms the deployment can reach the database. Returns no data or secrets. */
export async function GET() {
  // Which required settings this deployment can see (names only, never values).
  const env = {
    DATABASE_URL: Boolean(process.env.DATABASE_URL),
    NEXT_PUBLIC_SUPABASE_URL: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
    DISCORD_OFFICER_ROLE_ID: Boolean(process.env.DISCORD_OFFICER_ROLE_ID),
  };
  // The host this request arrived with. Behind the website's rewrite, shows whether the public host is passed on.
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ ok: false, db: "DATABASE_URL not set" }, { status: 503 });
  let port: string | undefined;
  try { port = new URL(url).port || undefined; } catch { return Response.json({ ok: false, db: "DATABASE_URL is not a valid URL" }, { status: 503 }); }
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: "ok", port, env, host });
  } catch (e) {
    // The driver's own error is inside the one from Drizzle. Only its code goes out: the message can hold the address.
    const { code, message = "" } = ((e as { cause?: unknown }).cause ?? e) as { code?: string; message?: string };
    const db = /max ?clients|too many (clients|connections)|connection slots/i.test(message) ? "too many connections" : "unreachable";
    return Response.json({ ok: false, db, port, code, env }, { status: 503 });
  }
}
