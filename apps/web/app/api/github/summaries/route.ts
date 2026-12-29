import { createHash, timingSafeEqual } from "node:crypto";
import { nightlySummaries } from "@/lib/github/summarize";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Vercel calls this once a night (see vercel.json) with CRON_SECRET. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "CRON_SECRET is not set on the server" }, { status: 503 });
  if (!timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`))) return Response.json({ error: "Wrong secret" }, { status: 401 });
  try {
    return Response.json(await nightlySummaries());
  } catch (e) {
    console.error("github summaries failed", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
