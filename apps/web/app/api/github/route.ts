import { createHmac, timingSafeEqual } from "node:crypto";
import { handleGitHub } from "@/lib/github/ingest";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Receives events from the club's GitHub organization webhook. GitHub signs each one with the shared secret. */
export async function POST(request: Request) {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || secret.length < 32) return Response.json({ error: "GITHUB_WEBHOOK_SECRET is not set on the server" }, { status: 503 });
  const text = await request.text();
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(text).digest("hex")}`);
  const sent = Buffer.from(request.headers.get("x-hub-signature-256") ?? "");
  if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) return Response.json({ error: "Wrong signature" }, { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return Response.json({ error: "Set the webhook's content type to application/json" }, { status: 400 });
  }
  try {
    return Response.json(await handleGitHub(request.headers.get("x-github-event") ?? "", payload));
  } catch (e) {
    console.error("github event failed", e instanceof Error ? e.name : "unknown");
    return Response.json({ error: "Server error" }, { status: 500 });
  }
}
