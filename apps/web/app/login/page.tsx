import Link from "next/link";
import { redirect } from "next/navigation";
import { getOfficer } from "@/lib/auth";
import { signInWithDiscord, signInWithGitHub } from "./actions";

const MESSAGES: Record<string, string> = {
  not_officer: "That account isn't an officer. Ask the president to add you to the GitHub officers team or give you the Officer role in Discord.",
  github_org_blocked: "The GitHub org hasn't approved this app yet. An org owner needs to approve it under the org's third-party access settings.",
  discord_not_member: "That Discord account isn't in the Thinking Machines server.",
  reverify: "It's been a while. Sign in again to confirm you're still an officer.",
  provider_error: "Couldn't confirm officer status. Try again in a minute.",
  oauth: "Sign-in didn't finish. Try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; other?: string }> }) {
  if (await getOfficer()) redirect("/");
  const { error, other } = await searchParams;
  const message = error ? MESSAGES[error] : undefined;
  const showOther = other === "1";
  return (
    <main className="login">
      <h1>Operations</h1>
      <p className="muted">Thinking Machines officers only.</p>
      {message && <p className="error" role="alert">{message}</p>}
      {showOther ? (
        <>
          <form action={signInWithDiscord}>
            <button type="submit" className="primary">Sign in with Discord</button>
          </form>
          <p className="small muted">Needs the Officer role in the club Discord server.</p>
          <p className="small"><Link href="/login">Back to GitHub sign-in</Link></p>
        </>
      ) : (
        <>
          <form action={signInWithGitHub}>
            <button type="submit" className="primary">Sign in with GitHub</button>
          </form>
          <p className="small muted">Needs membership in the club GitHub org&apos;s officers team.</p>
          <p className="small"><Link href="/login?other=1">I don&apos;t have GitHub</Link></p>
        </>
      )}
    </main>
  );
}
