import { redirect } from "next/navigation";
import { getOfficer } from "@/lib/auth";
import { signInWithDiscord, signInWithGitHub } from "./actions";
import { DiscordPicture, GitHubPicture } from "./pictures";

// Anyone can open this page, so it says who can get in, but not what's inside.
const NO_ACCESS = "That account doesn't have access. If you're an officer, try the other button or ask the president.";
const MESSAGES: Record<string, string> = {
  not_officer: NO_ACCESS,
  discord_not_member: NO_ACCESS,
  github_org_blocked: "GitHub sign-in isn't working for the club right now. Use Discord, and let the president know.",
  reverify: "It's been a while. Please sign in again.",
  provider_error: "We couldn't check your account. Try again in a minute.",
  oauth: "Sign-in didn't finish. Try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getOfficer()) redirect("/");
  const { error } = await searchParams;
  const message = error ? MESSAGES[error] : undefined;
  return (
    <main className="login">
      <h1>Thinking Machines</h1>
      <p className="muted">Sign in to the officers&apos; site.</p>
      {message && <p className="error" role="alert">{message}</p>}
      <form action={signInWithGitHub}>
        <button type="submit"><GitHubPicture /><span><strong>Continue with GitHub</strong><span className="muted">Requires access to the Thinking Machines GitHub organization and its officers team.</span></span></button>
      </form>
      <form action={signInWithDiscord}>
        <button type="submit"><DiscordPicture /><span><strong>Continue with Discord</strong><span className="muted">Requires access to the Thinking Machines Discord server and the Officer role.</span></span></button>
      </form>
    </main>
  );
}
