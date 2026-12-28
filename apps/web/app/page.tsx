import Link from "next/link";
import { requireOfficer } from "@/lib/auth";
import { BASE_PATH } from "@/lib/paths";

const ROLE_LABELS: Record<string, string> = {
  president: "President",
  researcher: "Researcher",
  treasurer: "Treasurer",
  content_creator: "Content Creator",
  marketing: "Marketing/Outreach",
  events: "Events",
};

export default async function Home() {
  const officer = await requireOfficer();
  const roles = officer.roles.map((r) => ROLE_LABELS[r] ?? r).join(", ");
  return (
    <main>
      <header className="top">
        <h1>Operations</h1>
        <form action={`${BASE_PATH}/auth/signout`} method="post">
          <button type="submit">Sign out</button>
        </form>
      </header>
      <p>
        Signed in as <strong>{officer.name}</strong>
        {roles && <span className="muted"> · {roles}</span>}
      </p>
      <p className="muted">The task board is coming next.</p>
      <p><Link href="/calendar">Calendar</Link> <span className="muted small">· events, and which Google calendar shows them</span></p>
      <p><Link href="/memory">What the agent knows</Link> <span className="muted small">· memory, tasks and calendar</span></p>
      <p><Link href="/replies">Email replies</Link> <span className="muted small">· check what the agent wrote, then send it</span></p>
      {officer.isAdmin && <p><Link href="/test">Test runs</Link> <span className="muted small">· replay Discord, Drive and email through the agent</span></p>}
      {officer.isAdmin && <p><Link href="/drive">Drive sync</Link> <span className="muted small">· what the app has read from the club folder</span></p>}
    </main>
  );
}
