import { createHash, timingSafeEqual } from "node:crypto";
import { BadPayload, handleDrive } from "@/lib/drive/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Receives the club folder's files and activity from the Apps Script in integrations/drive-sync. */
export async function POST(request: Request) {
  const secret = process.env.DRIVE_SYNC_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "DRIVE_SYNC_SECRET is not set on the server" }, { status: 503 });
  const sent = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!timingSafeEqual(digest(sent), digest(secret))) return Response.json({ error: "Wrong secret" }, { status: 401 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    return Response.json(await handleDrive(payload));
  } catch (e) {
    if (e instanceof BadPayload) return Response.json({ error: e.message }, { status: 400 });
    console.error("drive sync failed", e);
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
