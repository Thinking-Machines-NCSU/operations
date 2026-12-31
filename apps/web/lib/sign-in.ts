import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Provider } from "./access";
import { appUrl } from "./origin";
import { BASE_PATH, JOINING_COOKIE } from "./paths";
import { createSupabase } from "./supabase/server";

// Extra scopes let the callback check membership with the user's own token:
// read:org → GitHub team membership; guilds.members.read → Discord roles in the club server.
const SCOPES = { github: "read:user user:email read:org", discord: "identify email guilds.members.read" } as const;

/** Sends them to GitHub or Discord. `joining`: to add that sign-in to the profile they're signed in to now. */
export async function startSignIn(provider: Provider, { joining = false } = {}): Promise<never> {
  const supabase = await createSupabase();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: (await appUrl(`/auth/callback?provider=${provider}`)).toString(), scopes: SCOPES[provider] },
  });
  // An ordinary sign-in clears it, so one that was given up on can't join anything later.
  (await cookies()).set(JOINING_COOKIE, joining ? provider : "", { path: BASE_PATH, maxAge: joining ? 600 : 0, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  if (error || !data.url) redirect(joining ? "/account?error=oauth" : "/login?error=oauth");
  redirect(data.url);
}
