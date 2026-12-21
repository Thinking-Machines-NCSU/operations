import { NextResponse, type NextRequest } from "next/server";
import { checkDiscord, checkGitHub } from "@/lib/access";
import { recordSignIn } from "@/lib/auth";
import { createSupabase } from "@/lib/supabase/server";

/**
 * Provider → Supabase → here. Exchanges the code for a session, then uses the provider token (available only
 * now) to confirm GitHub team or Discord role membership. Anyone who fails is signed out.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const fail = (error: string) => NextResponse.redirect(new URL(`/login?error=${error}`, origin));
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
  return NextResponse.redirect(new URL("/", origin));
}
