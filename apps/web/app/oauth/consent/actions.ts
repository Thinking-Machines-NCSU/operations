"use server";
import { redirect } from "next/navigation";
import { requireOfficer } from "@/lib/auth";
import { rememberAgent } from "@/lib/mcp/auth";
import { AUTHORIZATION_ID } from "@/lib/paths";
import { createSupabase } from "@/lib/supabase/server";

async function answer(form: FormData, allow: boolean) {
  await requireOfficer();
  const id = String(form.get("authorization_id") ?? "");
  if (!AUTHORIZATION_ID.test(id)) redirect("/oauth/consent");
  const { oauth } = (await createSupabase()).auth;
  if (allow) {
    // Asked again here, so the name comes from Supabase and not from the form.
    const { data } = await oauth.getAuthorizationDetails(id);
    if (!data) redirect("/oauth/consent");
    if ("client" in data) await rememberAgent(data.client.id, data.client.name);
  }
  const { data } = await (allow ? oauth.approveAuthorization(id, { skipBrowserRedirect: true }) : oauth.denyAuthorization(id, { skipBrowserRedirect: true }));
  redirect(data?.redirect_url ?? "/oauth/consent");
}

export async function allowAgent(form: FormData) { await answer(form, true); }
export async function denyAgent(form: FormData) { await answer(form, false); }
