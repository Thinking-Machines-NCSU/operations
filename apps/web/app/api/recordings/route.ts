import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Problem } from "@/lib/answer";
import { endRecording, saveSpoken, startRecording } from "@/lib/meetings/recordings";
import { TryAgain } from "@/lib/meetings/transcribe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const digest = (s: string) => createHash("sha256").update(s).digest();
/** 90 seconds of 16 kHz, one channel, 16-bit, and its header. */
const MAX_WAV = 44 + 90 * 32_000;

const Said = z.discriminatedUnion("do", [
  z.object({ do: z.literal("check") }),
  z.object({ do: z.literal("start"), channel: z.string().trim().min(1).max(100) }),
  z.object({
    do: z.literal("spoken"), id: z.uuid(), n: z.number().int().min(0).max(100_000), at: z.number().int().min(0).max(24 * 3_600_000),
    who: z.string().regex(/^\d{1,25}$/), name: z.string().trim().min(1).max(100), wav: z.string().max(Math.ceil(MAX_WAV / 3) * 4),
  }),
  z.object({ do: z.literal("end"), id: z.uuid() }),
]);

/** What the bot in integrations/meeting-bot hears, one person's turn at a time. */
export async function POST(request: Request) {
  const secret = process.env.MEETING_BOT_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "MEETING_BOT_SECRET is not set on the server" }, { status: 503 });
  const sent = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!timingSafeEqual(digest(sent), digest(secret))) return Response.json({ error: "Wrong secret" }, { status: 401 });
  try {
    const said = Said.parse(await request.json());
    if (said.do === "start") return Response.json({ id: await startRecording(said.channel) });
    if (said.do === "end") await endRecording(said.id);
    if (said.do === "spoken") {
      const wav = Buffer.from(said.wav, "base64");
      if (wav.length <= 44 || wav.length > MAX_WAV || wav.toString("latin1", 0, 4) !== "RIFF") throw new Problem("That isn't a WAV this can read.");
      await saveSpoken({ ...said, wav });
    }
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof Problem) return Response.json({ error: e.message }, { status: e.code === "gone" ? 404 : 400 });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "That isn't filled in right" }, { status: 400 });
    if (e instanceof TryAgain) { console.error("transcription failed:", e.message); return Response.json({ error: "Try again" }, { status: 502 }); }
    console.error("recording failed", e);
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
