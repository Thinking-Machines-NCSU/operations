import { z } from "zod";
import { answerOfficer } from "@/lib/agent/chat";
import { MAX_MESSAGE, MAX_TURNS, type ChatEvent } from "@/lib/agent/chat-types";
import { FileError, fileText, MAX_FILE_CHARS } from "@/lib/agent/files";
import { getOfficer } from "@/lib/auth";

export const maxDuration = 120;

const Turn = z.object({
  you: z.string().max(MAX_MESSAGE),
  file: z.object({ name: z.string().max(200), text: z.string().max(MAX_FILE_CHARS + 100) }).optional(),
  answer: z.string().max(20_000),
  did: z.array(z.string().max(1000)).max(50),
});
const Body = z.object({ message: z.string().trim().max(MAX_MESSAGE), turns: z.array(Turn).max(MAX_TURNS) });

/** In words an officer can act on. Anything else only goes to the server's log. */
function explain(e: unknown) {
  if (e instanceof FileError) return e.message;
  const text = e instanceof Error ? e.message : "";
  console.error("chat failed:", text.slice(0, 300) || "unknown");
  if (/ 402:|(key|credit|spend\w*) limit|insufficient/i.test(text)) return "The agent is out of money for now. Add credits, or raise its monthly limit in OpenRouter.";
  if (/ 429:/.test(text)) return "The model is busy right now. Try again in a minute.";
  if (/^Missing env var|LLM_PROVIDER/.test(text)) return "The agent isn't set up on this server yet.";
  return "Something went wrong. Anything listed here was still saved.";
}

/** One message to the agent. Answers with a line of JSON for each thing that happens. */
export async function POST(request: Request) {
  const headers = { "cache-control": "private, no-store" };
  const say = (error: string, status: number) => Response.json({ error }, { status, headers });
  // Only our own pages can use an officer's sign-in for this.
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin") return say("Not allowed.", 403);
  const officer = await getOfficer();
  if (!officer) return say("You're signed out. Reload the page to sign in again.", 401);

  const form = await request.formData().catch(() => null);
  let json: unknown;
  try { json = JSON.parse(String(form?.get("chat"))); } catch { /* Not JSON: refused below. */ }
  const body = Body.safeParse(json);
  const upload = form?.get("file");
  const file = upload instanceof File ? upload : null;
  if (!body.success || (!body.data.message && !file)) return say("That message is too long or empty.", 400);

  const lines = new TextEncoder();
  const stopped = new AbortController();
  request.signal.addEventListener("abort", () => stopped.abort());
  return new Response(new ReadableStream({
    async start(out) {
      const send = (e: ChatEvent) => { if (!stopped.signal.aborted) out.enqueue(lines.encode(`${JSON.stringify(e)}\n`)); };
      try {
        let added;
        if (file) {
          const name = file.name.replace(/\s+/g, " ").slice(0, 200);
          send({ type: "step", text: `Reading ${name}` });
          added = { name, text: await fileText(file) };
          // The browser sends it back with later messages, so nothing is kept here.
          send({ type: "file", text: added.text });
        }
        await answerOfficer(officer, body.data.turns, body.data.message, added, send, stopped.signal);
      } catch (e) {
        send({ type: "error", text: explain(e) });
      }
      if (!stopped.signal.aborted) out.close();
    },
    cancel() { stopped.abort(); },
  }), { headers: { ...headers, "content-type": "application/x-ndjson; charset=utf-8", "x-accel-buffering": "no" } });
}
