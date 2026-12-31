import "server-only";
import { Problem } from "../answer";

// Speech to text, through OpenRouter. About a cent for an hour of talking.

const MODEL = "openai/whisper-large-v3-turbo";

/** The provider couldn't do it right now. Trying again is fine. */
export class TryAgain extends Error {}

export async function transcribe(wav: Buffer): Promise<{ text: string; cost: number | null }> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(45_000),
      // Without a language, a short "yeah" can come back in another one. Only providers that don't keep what they're sent.
      body: JSON.stringify({ model: MODEL, input_audio: { data: wav.toString("base64"), format: "wav" }, language: "en", temperature: 0, provider: { data_collection: "deny" } }),
    });
  } catch (e) {
    throw new TryAgain(`OpenRouter: ${e instanceof Error ? e.name : "failed"}`);
  }
  if (!res.ok) {
    const why = (await res.text().catch(() => "")).slice(0, 300);
    if (res.status === 400 || res.status === 413) { console.error(`transcription refused: ${why}`); throw new Problem("That audio couldn't be read."); }
    throw new TryAgain(`OpenRouter ${res.status}: ${why}`);
  }
  const body = (await res.json()) as { text?: string; usage?: { cost?: number } };
  if (typeof body.text !== "string") throw new TryAgain("OpenRouter answered without a text");
  return { text: body.text.replace(/\s+/g, " ").trim(), cost: body.usage?.cost ?? null };
}
