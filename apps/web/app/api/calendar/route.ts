import { createHash, timingSafeEqual } from "node:crypto";
import { BadPayload } from "@/lib/drive/ingest";
import { handleCalendar } from "@/lib/calendar/sync";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();

/** Receives the club's calendars from the Apps Script in integrations/calendar-sync, and returns what to change there. */
export async function POST(request: Request) {
  const secret = process.env.CALENDAR_SYNC_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "CALENDAR_SYNC_SECRET is not set on the server" }, { status: 503 });
  const sent = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!timingSafeEqual(digest(sent), digest(secret))) return Response.json({ error: "Wrong secret" }, { status: 401 });
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "Body must be JSON" }, { status: 400 });
  }
  try {
    return Response.json(await handleCalendar(payload));
  } catch (e) {
    if (e instanceof BadPayload) return Response.json({ error: e.message }, { status: 400 });
    console.error("calendar sync failed", e);
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
