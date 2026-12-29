import "server-only";
import { agentClients, type Officer } from "@operations/core";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { eq } from "drizzle-orm";
import { officerFor } from "../auth";
import { getDb } from "../db";
import { env } from "../env";
import { appUrl } from "../origin";

// Officers connect their own agents (Claude, ChatGPT...) with the same sign-in as the app. Supabase Auth runs the
// OAuth part and gives the agent a token that carries the app's id as client_id.

export type AgentSession = { officer: Officer; /** The agent's name, like "Claude". */ via: string };
type Checked = { session: AgentSession } | { session: null; reason: "signed_out" | "not_officer" | "reverify" };

export const endpointUrl = () => appUrl("/api/mcp");
export const metadataUrl = () => appUrl("/api/mcp/metadata");

/** Kept between requests, so Supabase's public keys aren't fetched every time. */
let client: SupabaseClient | undefined;
const supabase = () => (client ??= createClient(env.supabaseUrl, env.supabaseKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }));

export async function checkAgent(request: Request): Promise<Checked> {
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return { session: null, reason: "signed_out" };
  const { data } = await supabase().auth.getClaims(token).catch(() => ({ data: null }));
  const claims = data?.claims;
  // Only tokens made for an agent: one from the app's own sign-in has no client_id.
  if (!claims?.sub || typeof claims.client_id !== "string") return { session: null, reason: "signed_out" };
  const [state, [app]] = await Promise.all([officerFor(claims.sub), getDb().select().from(agentClients).where(eq(agentClients.clientId, claims.client_id))]);
  // Without a row, the officer never approved it on our own page.
  if (!app) return { session: null, reason: "signed_out" };
  return state.officer ? { session: { officer: state.officer, via: app.name } } : { session: null, reason: state.reason };
}

/** "Claude Code (operations)" → "Claude Code". Apps pick their own names, so keep it short and plain. */
export const agentName = (name: string | undefined) =>
  (name ?? "").normalize("NFKC").replace(/\(.*$/, "").replace(/[^\p{L}\p{N} .'&-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 30).trim() || "Agent";

export async function rememberAgent(clientId: string, name: string | undefined) {
  await getDb().insert(agentClients).values({ clientId, name: agentName(name) }).onConflictDoUpdate({ target: agentClients.clientId, set: { name: agentName(name) } });
}
