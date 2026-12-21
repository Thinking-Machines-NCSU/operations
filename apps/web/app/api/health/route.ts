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
    const code = (e as { code?: string }).code;
    return Response.json({ ok: false, db: "unreachable", port, code, env }, { status: 503 });
  }
}
