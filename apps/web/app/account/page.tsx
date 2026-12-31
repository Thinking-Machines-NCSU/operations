import type { Metadata } from "next";
import { SubmitButton } from "@/components/submit-button";
import { requireOfficer } from "@/lib/auth";
import { connectDiscord, connectGitHub, skip } from "./actions";

export const metadata: Metadata = { title: "Your account" };

const MESSAGES: Record<string, string> = {
  taken: "You already have a different account of that kind connected. Ask an admin to sort it out.",
  off: "One of those profiles was turned off by an admin, so they can't be joined.",
  not_officer: "That account isn't an officer's, so it wasn't connected. It needs the club's GitHub officers team, or the Officer role in Discord.",
  github_org_blocked: "The GitHub org hasn't approved this app yet, so GitHub couldn't be connected.",
  discord_not_member: "That Discord account isn't in the Thinking Machines server, so it wasn't connected.",
  provider_error: "Couldn't check that account. Try again in a minute.",
  oauth: "That didn't finish. Try again.",
};

/** Shows which sign-ins an officer has connected. Someone with only one is brought here once, after signing in. */
export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; asked?: string }> }) {
  const officer = await requireOfficer(), { error, asked } = await searchParams;
  const github = officer.githubUserId !== null, discord = officer.discordUserId !== null, missing = github ? (discord ? null : "Discord") : "GitHub";
  return (
    <main className="login">
      <h1>{missing ? `Connect ${missing} too` : "Your account"}</h1>
      {error && MESSAGES[error] && <p className="error" role="alert">{MESSAGES[error]}</p>}
      {missing
        ? <p>Then you can sign in either way as {officer.name}. If you&apos;ve used {missing} here before, that profile becomes part of this one.</p>
        : <p>GitHub and Discord are both connected. You can sign in with either one as {officer.name}.</p>}
      {missing && (
        <form className="consent">
          <SubmitButton className="primary" pendingText="Connecting…" formAction={missing === "GitHub" ? connectGitHub : connectDiscord}>{`Connect ${missing}`}</SubmitButton>
          {asked && <SubmitButton pendingText="One moment…" formAction={skip}>Not now</SubmitButton>}
        </form>
      )}
    </main>
  );
}
