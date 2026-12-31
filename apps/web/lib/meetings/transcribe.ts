import "server-only";
import { Problem } from "../answer";

// Speech to text, through OpenRouter. Ten cents for an hour of talking.

/** Knows the club's names and terms when it's told them. */
const MODEL = "microsoft/mai-transcribe-2.5";
/** Gets more words wrong, but takes over when the first one can't do it, so nothing anyone said is lost. */
const BACKUP = "openai/whisper-large-v3";

/** The provider couldn't do it right now. Trying again is fine. */
export class TryAgain extends Error {}

class Refused extends Error {}

/** `terms` are names and words it may hear, spelled the way the club does. */
export async function transcribe(wav: Buffer, terms: string[]): Promise<{ text: string; cost: number | null }> {
  try {
    return await ask(wav, { model: MODEL, ...(terms.length ? { keyterms: terms } : {}) });
  } catch (e) {
    if (!(e instanceof Refused || e instanceof TryAgain)) throw e;
    console.error(`${MODEL} failed: ${e.message}`);
  }
  try {
    return await ask(wav, { model: BACKUP, temperature: 0 });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    console.error(`transcription refused by ${BACKUP}: ${e.message}`);
    throw new Problem("That audio couldn't be read.");
  }
}

async function ask(wav: Buffer, options: { model: string; keyterms?: string[]; temperature?: number }): Promise<{ text: string; cost: number | null }> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  let res: Response;
  try {
    res = await fetch("https://openrouter.ai/api/v1/audio/transcriptions", {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, cache: "no-store", signal: AbortSignal.timeout(25_000),
      // Without a language, a short "yeah" can come back in another one. Only providers that don't keep what they're sent.
      body: JSON.stringify({ ...options, input_audio: { data: wav.toString("base64"), format: "wav" }, language: "en", provider: { data_collection: "deny", zdr: true } }),
    });
  } catch (e) {
    throw new TryAgain(`OpenRouter: ${e instanceof Error ? e.name : "failed"}`);
  }
  if (!res.ok) {
    const why = (await res.text().catch(() => "")).slice(0, 300);
    // 404: no provider for it, or none that keeps nothing.
    if ([400, 404, 413, 422].includes(res.status)) throw new Refused(`${res.status} ${why}`);
    throw new TryAgain(`OpenRouter ${res.status}: ${why}`);
  }
  const body = (await res.json()) as { text?: string; usage?: { cost?: number } };
  if (typeof body.text !== "string") throw new TryAgain("OpenRouter answered without a text");
  return { text: body.text.replace(/\s+/g, " ").trim(), cost: body.usage?.cost ?? null };
}
