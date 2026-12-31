import Link from "next/link";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { linearEntries } from "@/lib/linear/import";
import { bringInLinear } from "./actions";

const when = (d: Date | null) => d?.toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Brings in the club's old Linear board, once, for replays. */
export default async function LinearPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireAdmin();
  const { error } = await searchParams, entries = await linearEntries();
  return (
    <main>
      <header className="top"><h1>Bring in Linear</h1><Link href="/test">Test runs</Link></header>
      <p className="muted">Upload the CSV from Linear&apos;s Export data. Test runs then see each issue on the day it was added and the day it was finished. Officers and their agents can search it too.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <form action={bringInLinear} className="card run-form">
        <label>File <input type="file" name="file" accept=".csv,text/csv" required /></label>
        <label>Team <input name="team" defaultValue="Thinking Machines" required /></label>
        <SubmitButton className="primary" pendingText="Bringing it in…">{entries.length ? "Bring it in again" : "Bring it in"}</SubmitButton>
      </form>
      {entries.length > 0 && (
        <>
          <h2>In the app <span className="muted small">{entries.length} entries</span></h2>
          <ul className="items">
            {entries.map((e) => <li key={e.id} className="item"><span className="muted small">{when(e.postedAt)} · {e.context}{e.author ? ` · ${e.author}` : ""}</span><div className="notes">{e.text}</div></li>)}
          </ul>
        </>
      )}
    </main>
  );
}
