import { clubBriefs, clubItems, clubReflections, type ClubItem } from "@operations/core";
import { asc, desc, isNull } from "drizzle-orm";
import { ClubItemRow } from "@/components/club-item";
import { SubmitButton } from "@/components/submit-button";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { itemSources } from "@/lib/items";
import { deleteItem, restoreItem } from "./actions";

const DELETED_SHOWN = 20;

/** Everything the agent keeps for the club. Officers can only delete: the agent does the rest. */
export default async function MemoryPage() {
  await requireOfficer();
  const db = getDb();
  const [items, [brief], [learned]] = await Promise.all([
    db.select().from(clubItems).where(isNull(clubItems.runId)).orderBy(asc(clubItems.date), asc(clubItems.createdAt)),
    db.select().from(clubBriefs).where(isNull(clubBriefs.runId)).orderBy(desc(clubBriefs.day)).limit(1),
    db.select().from(clubReflections).where(isNull(clubReflections.runId)).orderBy(desc(clubReflections.day), desc(clubReflections.createdAt)).limit(1),
  ]);
  const sourcesOf = await itemSources(items);
  const current = items.filter((i) => !i.deletedAt);
  const deleted = items.filter((i) => i.deletedAt).sort((a, b) => b.deletedAt!.getTime() - a.deletedAt!.getTime()).slice(0, DELETED_SHOWN);
  const sections: [string, ClubItem[]][] = [
    ["Standing rules", current.filter((i) => i.standing)],
    ["Memory", current.filter((i) => i.kind === "memory" && !i.standing)],
    ["Tasks", current.filter((i) => i.kind === "task").sort((a, b) => Number(a.done) - Number(b.done))],
    ["Calendar", current.filter((i) => i.kind === "event")],
  ];

  return (
    <main>
      <h1>What the agent knows</h1>
      <p className="muted">Hover an item to see where it came from. If something is wrong, delete it and the agent won&apos;t add it back.</p>
      {brief && (
        <details className="card">
          <summary>Club brief <span className="muted small">· {brief.day}</span></summary>
          <div className="notes small">{brief.text}</div>
        </details>
      )}
      {learned && learned.lessons.length > 0 && (
        <details className="card">
          <summary>What it has learned about its own work <span className="muted small">· {learned.day}</span></summary>
          <ul className="small">{learned.lessons.map((l) => <li key={l}>{l}</li>)}</ul>
        </details>
      )}
      {sections.map(([title, list]) => (
        <section key={title} className="group">
          <h2>{title} <span className="muted small">{list.length}</span></h2>
          {list.length === 0 ? <p className="muted small">Nothing yet.</p> : (
            <ul className="items">
              {list.map((i) => (
                <ClubItemRow key={i.id} item={i} sources={sourcesOf(i)}>
                  <form action={deleteItem} className="item-action">
                    <input type="hidden" name="id" value={i.id} />
                    <SubmitButton pendingText="Deleting…">Delete</SubmitButton>
                  </form>
                </ClubItemRow>
              ))}
            </ul>
          )}
        </section>
      ))}
      {deleted.length > 0 && (
        <details>
          <summary className="muted">Recently deleted <span className="small">{deleted.length}</span></summary>
          <ul className="items">
            {deleted.map((i) => (
              <ClubItemRow key={i.id} item={i} sources={sourcesOf(i)}>
                <form action={restoreItem} className="item-action">
                  <input type="hidden" name="id" value={i.id} />
                  <SubmitButton pendingText="Restoring…">Restore</SubmitButton>
                </form>
              </ClubItemRow>
            ))}
          </ul>
        </details>
      )}
    </main>
  );
}
