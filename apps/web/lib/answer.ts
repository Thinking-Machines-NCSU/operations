import "server-only";
import type { Officer } from "@operations/core";
import { z } from "zod";
import { getOfficer } from "./auth";

// How the app's own API answers its pages.

/** secret: holds a login. changed: someone else got there first. gone: deleted. invalid: anything else to fix. */
export type ProblemCode = "secret" | "changed" | "gone" | "invalid";
/** Something the officer or their agent can fix. The message is shown to them. */
export class Problem<Now = unknown> extends Error {
  constructor(message: string, readonly code: ProblemCode = "invalid", /** How it is now, if someone else changed it. */ readonly now?: Now) { super(message); }
}

const headers = { "cache-control": "private, no-store" };
const STATUS: Record<ProblemCode, number> = { secret: 422, changed: 409, gone: 404, invalid: 400 };
const fail = (status: number, failure: { error: string; code: ProblemCode | "signed_out" | "failed"; now?: unknown }) => Response.json(failure, { status, headers });

/** Runs one request for a signed-in officer, and puts what went wrong in words. Null answers with nothing (204). */
export async function answer(request: Request, work: (officer: Officer) => Promise<object | null>) {
  // Only our own pages can use an officer's sign-in for this.
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin" && from !== "none") return fail(403, { error: "Not allowed.", code: "failed" });
  const officer = await getOfficer();
  if (!officer) return fail(401, { error: "You're signed out. Sign in again in another tab, then try again.", code: "signed_out" });
  try {
    const result = await work(officer);
    return result ? Response.json(result, { headers }) : new Response(null, { status: 204, headers });
  } catch (e) {
    if (e instanceof Problem) return fail(STATUS[e.code], { error: e.message, code: e.code, now: e.now });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return fail(400, { error: "Something in that isn't filled in right.", code: "invalid" });
    // Database errors can hold club data, so only the server's log gets them.
    console.error("request failed", e);
    return fail(500, { error: "That didn't save. Try again.", code: "failed" });
  }
}
