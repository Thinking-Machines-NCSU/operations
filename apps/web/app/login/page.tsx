import { redirect } from "next/navigation";
import { getOfficer } from "@/lib/auth";
import { signInWithGoogle } from "./actions";

const MESSAGES: Record<string, string> = {
  not_ncsu: "Sign in with your @ncsu.edu Google account.",
  not_officer: "That account isn't on the officer list. Ask the president to add you.",
  oauth: "Google sign-in didn't finish. Try again.",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getOfficer()) redirect("/");
  const { error } = await searchParams;
  const message = error ? MESSAGES[error] : undefined;
  return (
    <main className="login">
      <h1>Operations</h1>
      <p className="muted">Thinking Machines officers only.</p>
      {message && <p className="error" role="alert">{message}</p>}
      <form action={signInWithGoogle}>
        <button type="submit" className="primary">Sign in with Google</button>
      </form>
    </main>
  );
}
