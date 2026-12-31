import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SubmitButton } from "@/components/submit-button";
import { requireOfficer } from "@/lib/auth";
import { agentName } from "@/lib/mcp/auth";
import { AUTHORIZATION_ID } from "@/lib/paths";
import { createSupabase } from "@/lib/supabase/server";
import { allowAgent, denyAgent } from "./actions";

export const metadata: Metadata = { title: "Connect an agent" };

const LOCAL = ["localhost", "127.0.0.1", "[::1]"];
/** Where the sign-in goes. Anyone can call their app "Claude", so this is what an officer should check. */
function destination(uri: string) {
  try {
    const url = new URL(uri);
    return LOCAL.includes(url.hostname) ? "an app on this computer" : url.host || `the app that opens ${url.protocol}`;
  } catch {
    return "an unknown address";
  }
}

export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ authorization_id?: string }> }) {
  const officer = await requireOfficer();
  const { authorization_id: id } = await searchParams;
  const { data } = id && AUTHORIZATION_ID.test(id) ? await (await createSupabase()).auth.oauth.getAuthorizationDetails(id) : { data: null };
  // They allowed this agent before.
  if (data && "redirect_url" in data) redirect(data.redirect_url);
  if (!id || !data) {
    return (
      <main className="login">
        <h1>Connect an agent</h1>
        <p className="muted">This request ran out or was already used. Start again from your agent.</p>
      </main>
    );
  }
  const name = agentName(data.client.name);
  return (
    <main className="login">
      <h1>Connect {name}?</h1>
      <p>It can read the club&apos;s Drive, messages, emails, GitHub activity, meeting transcripts, tasks and calendar, and change tasks, events, drafts and notes as {officer.name} + {name}. It can also send an email reply when you tell it to.</p>
      <p>Access goes to <strong>{destination(data.redirect_uri)}</strong>. Only continue if you started this.</p>
      <form className="consent">
        <input type="hidden" name="authorization_id" value={id} />
        <SubmitButton className="primary" pendingText="Connecting…" formAction={allowAgent}>Connect</SubmitButton>
        <SubmitButton pendingText="Cancelling…" formAction={denyAgent}>Cancel</SubmitButton>
      </form>
    </main>
  );
}
