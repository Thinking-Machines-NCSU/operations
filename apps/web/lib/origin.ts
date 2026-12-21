import "server-only";
import { headers } from "next/headers";
import { BASE_PATH } from "./paths";

/**
 * The origin users see. Behind the website's rewrite, the request may arrive with this deployment's own
 * vercel.app host, so production sets PUBLIC_ORIGIN (https://www.thinkingmachinesncsu.org). Previews and
 * localhost fall back to the request's host.
 */
export async function getOrigin(): Promise<string> {
  if (process.env.PUBLIC_ORIGIN) return process.env.PUBLIC_ORIGIN.replace(/\/$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/** Absolute URL for a path inside the app, e.g. appUrl("/login") → https://www.thinkingmachinesncsu.org/ops/login. */
export async function appUrl(path: string): Promise<URL> {
  return new URL(`${BASE_PATH}${path}`, await getOrigin());
}
