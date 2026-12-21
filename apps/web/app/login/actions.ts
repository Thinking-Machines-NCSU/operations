"use server";
import { redirect } from "next/navigation";
import { appUrl } from "@/lib/origin";
import { createSupabase } from "@/lib/supabase/server";

// Extra scopes let the callback check membership with the user's own token:
// read:org → GitHub team membership; guilds.members.read → Discord roles in the club server.
const SCOPES = { github: "read:user user:email read:org", discord: "identify email guilds.members.read" } as const;

async function signIn(provider: keyof typeof SCOPES) {
  const supabase = await createSupabase();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: (await appUrl(`/auth/callback?provider=${provider}`)).toString(), scopes: SCOPES[provider] },
  });
  if (error || !data.url) redirect("/login?error=oauth");
  redirect(data.url);
}

export async function signInWithGitHub() { await signIn("github"); }
export async function signInWithDiscord() { await signIn("discord"); }
