import { createHash, timingSafeEqual } from "node:crypto";
import { BadPayload } from "@/lib/drive/ingest";
import { handleGmail } from "@/lib/gmail/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Receives the club's email from the Apps Script in integrations/gmail-sync, and hands it approved replies. */
export async function POST(request: Request) {
  const secret = process.env.GMAIL_SYNC_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "GMAIL_SYNC_SECRET is not set on the server" }, { status: 503 });
  const sent = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!timingSafeEqual(digest(sent), digest(secret))) return Response.json({ error: "Wrong secret" }, { status: 401 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    return Response.json(await handleGmail(payload));
  } catch (e) {
    if (e instanceof BadPayload) return Response.json({ error: e.message }, { status: 400 });
    console.error("gmail sync failed", e);
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
