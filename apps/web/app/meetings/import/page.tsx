import { longDay } from "@/components/dates";
import { SubmitButton } from "@/components/submit-button";
import { requireAdmin } from "@/lib/admin";
import { meetingsInDocs } from "@/lib/meetings/import";
import { importMeetings } from "./actions";

export const maxDuration = 60;

/** Brings the club doc's meetings in, once. Shows exactly what each page will say before anything is saved. */
export default async function ImportPage() {
  await requireAdmin();
  const found = await meetingsInDocs(), waiting = found.filter((f) => !f.here);
  return (
    <main>
      <h1>Bring in meetings</h1>
      <p className="muted">From the schedule and weekly plans in the club&apos;s docs. After this, the page here is the real one: later changes to the doc don&apos;t come over, and the doc itself is left as it is.</p>
      {!found.length && <p>No schedule was found in the club docs.</p>}
      <form action={importMeetings}>
        <ul className="items">
          {found.map((f) => (
            <li key={f.date} className="card meeting-found">
              <label><input type="checkbox" name="date" value={f.date} defaultChecked={!f.here} disabled={f.here} /> <strong>{longDay(f.date)}</strong> {f.topic || "No topic yet"}</label>
              <p className="muted small">{f.here ? "Already here." : f.event ? `Goes with “${f.event.title}” (${f.event.ref}).` : "Adds an event, in the app only."} From “{f.doc}”.</p>
              {!f.here && (f.body ? <details><summary className="small">What the page will say</summary><pre>{f.body}</pre></details> : <p className="muted small">The doc has no plan for this week, so it starts empty.</p>)}
            </li>
          ))}
        </ul>
        {waiting.length > 0 && <SubmitButton className="primary" pendingText="Bringing them in…">Bring in the ones I ticked</SubmitButton>}
      </form>
    </main>
  );
}
