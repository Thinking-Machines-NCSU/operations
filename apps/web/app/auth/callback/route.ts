import { NextResponse, type NextRequest } from "next/server";
import { checkDiscord, checkGitHub } from "@/lib/access";
import { connect } from "@/lib/accounts";
import { getOfficer, recordSignIn } from "@/lib/auth";
import { appUrl } from "@/lib/origin";
import { ASKED_COOKIE, AUTHORIZATION_ID, BASE_PATH, CONNECT_COOKIE, JOINING_COOKIE } from "@/lib/paths";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Provider → Supabase → here. Exchanges the code for a session, then uses the provider token (available only
 * now) to confirm GitHub team or Discord role membership. Anyone who fails is signed out.
 *
 * Someone who was already signed in and chose to connect their other account keeps their profile, and this sign-in joins it.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  // From our own redirectTo, not app_metadata.provider: Supabase links same-email GitHub and Discord logins into
  // one user, and app_metadata keeps the first provider. A wrong value only makes the check fail.
  const provider = searchParams.get("provider");
  const supabase = await createSupabase();
  // Who they are has to be read first: the exchange replaces their session.
  const me = provider && request.cookies.get(JOINING_COOKIE)?.value === provider ? await getOfficer() : null;
  const before = me ? (await supabase.auth.getSession()).data.session : null;
  const go = async (path: string) => {
    const response = NextResponse.redirect(await appUrl(path));
    response.cookies.set(JOINING_COOKIE, "", { path: BASE_PATH, maxAge: 0 });
    return response;
  };
  const fail = (error: string) => go(`/${me ? "account" : "login"}?error=${error}`);
  const code = searchParams.get("code");
  if (!code) return fail("oauth");

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  const token = data.session?.provider_token;
  /** Undoes the exchange. Someone who was signed in goes back to how they were. */
  const undo = async () => {
    await supabase.auth.signOut(before ? { scope: "local" } : undefined);
    if (before) await supabase.auth.setSession(before);
  };
  if (error || !data.user || !token) {
    if (data.session) await undo();
    return fail("oauth");
  }

  const meta = data.user.user_metadata ?? {};
  let result;
  try {
    result =
      provider === "github" ? await checkGitHub(token, meta)
      : provider === "discord" ? await checkDiscord(token, meta)
      : ({ ok: false, error: "provider_error" } as const);
  } catch {
    result = { ok: false, error: "provider_error" } as const;
  }

  if (me) {
    const joined = result.ok ? await connect(me.id, data.user.id, result.identity) : result.error;
    if (joined === "connected") return go("/account");
    await undo();
    return fail(joined);
  }

  const officer = result.ok ? await recordSignIn(data.user.id, result.identity) : null;
  if (!officer) {
    await undo();
    return fail(result.ok ? "not_officer" : result.error);
  }
  const connecting = request.cookies.get(CONNECT_COOKIE)?.value;
  if (!connecting || !AUTHORIZATION_ID.test(connecting)) {
    const both = officer.githubUserId && officer.discordUserId;
    return go(both || request.cookies.has(ASKED_COOKIE) ? "/" : "/account?asked=1");
  }
  const response = await go(`/oauth/consent?authorization_id=${connecting}`);
  response.cookies.set(CONNECT_COOKIE, "", { path: BASE_PATH, maxAge: 0 });
  return response;
}
