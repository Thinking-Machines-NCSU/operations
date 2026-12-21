import { NextResponse, type NextRequest } from "next/server";
import { createSupabase } from "@/lib/supabase/server";

async function signOut(request: NextRequest) {
  const supabase = await createSupabase();
  await supabase.auth.signOut();
  const error = request.nextUrl.searchParams.get("error");
  const url = new URL("/login", request.nextUrl.origin);
  if (error === "not_officer" || error === "reverify") url.searchParams.set("error", error);
  return NextResponse.redirect(url, { status: 303 });
}

/** POST from the sign-out button; GET when requireOfficer() bounces someone who lost access. */
export const POST = signOut;
export const GET = signOut;
