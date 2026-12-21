import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/origin";
import { createSupabase } from "@/lib/supabase/server";

async function signOut(request: NextRequest) {
  const supabase = await createSupabase();
  await supabase.auth.signOut();
  const error = request.nextUrl.searchParams.get("error");
  const url = await appUrl("/login");
  if (error === "not_officer" || error === "reverify") url.searchParams.set("error", error);
  return NextResponse.redirect(url, { status: 303 });
}

/** POST from the sign-out button; GET when requireOfficer() bounces someone who lost access. */
export const POST = signOut;
export const GET = signOut;
