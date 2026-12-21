import { NextResponse, type NextRequest } from "next/server";
import { checkEmail } from "@/lib/auth";
import { createSupabase } from "@/lib/supabase/server";

/** Google → Supabase → here. Exchanges the code for a session, then enforces the officer allowlist. */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl;
  const code = searchParams.get("code");
  if (!code) return NextResponse.redirect(new URL("/login?error=oauth", origin));

  const supabase = await createSupabase();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return NextResponse.redirect(new URL("/login?error=oauth", origin));

  const result = await checkEmail(data.user.email);
  if ("error" in result) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL(`/login?error=${result.error}`, origin));
  }
  return NextResponse.redirect(new URL("/", origin));
}
