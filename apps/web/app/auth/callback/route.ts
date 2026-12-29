import { NextResponse, type NextRequest } from "next/server";
import { checkDiscord, checkGitHub } from "@/lib/access";
import { recordSignIn } from "@/lib/auth";
import { appUrl } from "@/lib/origin";
import { AUTHORIZATION_ID, BASE_PATH, CONNECT_COOKIE } from "@/lib/paths";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Provider → Supabase → here. Exchanges the code for a session, then uses the provider token (available only
 * now) to confirm GitHub team or Discord role membership. Anyone who fails is signed out.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const fail = async (error: string) => NextResponse.redirect(await appUrl(`/login?error=${error}`));
  const code = searchParams.get("code");
  if (!code) return fail("oauth");

  const supabase = await createSupabase();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  const token = data.session?.provider_token;
  if (error || !data.user || !token) return fail("oauth");

  // From our own redirectTo, not app_metadata.provider: Supabase links same-email GitHub and Discord logins into
  // one user, and app_metadata keeps the first provider. A wrong value only makes the check fail.
  const provider = searchParams.get("provider");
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

  const officer = result.ok ? await recordSignIn(data.user.id, result.identity) : null;
  if (!officer) {
    await supabase.auth.signOut();
    return fail(result.ok ? "not_officer" : result.error);
  }
  const connecting = request.cookies.get(CONNECT_COOKIE)?.value;
  if (!connecting || !AUTHORIZATION_ID.test(connecting)) return NextResponse.redirect(await appUrl("/"));
  const response = NextResponse.redirect(await appUrl(`/oauth/consent?authorization_id=${connecting}`));
  response.cookies.set(CONNECT_COOKIE, "", { path: BASE_PATH, maxAge: 0 });
  return response;
}
