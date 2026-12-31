/**
 * The app is served at www.thinkingmachinesncsu.org/ops: the website's Vercel project rewrites /ops/* to this
 * deployment, which runs with basePath "/ops". Imported by next.config.ts, so no server-only imports here.
 */
export const BASE_PATH = "/ops";

/** Hosts users reach the app through (via the website's rewrite). Server Actions accept requests from them. */
export const PUBLIC_HOSTS = ["www.thinkingmachinesncsu.org", "thinkingmachinesncsu.org"];

/** Remembers which agent someone was connecting while they sign in. */
export const CONNECT_COOKIE = "ops_connecting";
export const AUTHORIZATION_ID = /^[\w-]{1,100}$/;

/** Set while a signed-in officer adds their other sign-in: "github" or "discord". */
export const JOINING_COOKIE = "ops_joining";
/** They said no to connecting the other one. */
export const ASKED_COOKIE = "ops_asked_connect";
