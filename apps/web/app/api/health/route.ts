import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Confirms the deployment can reach the database. Returns no data or secrets. */
export async function GET() {
  const url = process.env.DATABASE_URL;
  if (!url) return Response.json({ ok: false, db: "DATABASE_URL not set" }, { status: 503 });
  let port: string | undefined;
  try { port = new URL(url).port || undefined; } catch { return Response.json({ ok: false, db: "DATABASE_URL is not a valid URL" }, { status: 503 }); }
  try {
    await getDb().execute(sql`select 1`);
    return Response.json({ ok: true, db: "ok", port });
  } catch (e) {
    const code = (e as { code?: string }).code;
    return Response.json({ ok: false, db: "unreachable", port, code }, { status: 503 });
  }
}
