"use server";
import { redirect } from "next/navigation";
import { ALLOWED_EMAIL_DOMAIN } from "@/lib/env";
import { getOrigin } from "@/lib/origin";
import { createSupabase } from "@/lib/supabase/server";

export async function signInWithGoogle() {
  const supabase = await createSupabase();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${await getOrigin()}/auth/callback`,
      // hd only pre-filters Google's account picker; the callback enforces the domain.
      queryParams: { hd: ALLOWED_EMAIL_DOMAIN, prompt: "select_account" },
    },
  });
  if (error || !data.url) redirect("/login?error=oauth");
  redirect(data.url);
}
