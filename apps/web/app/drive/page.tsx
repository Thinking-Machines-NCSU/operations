import { driveEvents, driveFiles, driveSections, syncState } from "@operations/core";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";
import { currentText } from "@/lib/drive/versions";

const when = (d: Date) =>
  d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** The script checks every 5 minutes; three misses in a row means something is wrong. */
const LATE_MS = 16 * 60_000;

export default async function DrivePage() {
  await requireAdmin();
  const db = getDb();
  const [state] = await db.select().from(syncState).where(eq(syncState.key, "drive"));
  const files = await db
    .select({ file: driveFiles, sections: sql<number>`count(${driveSections.id})::int` })
    .from(driveFiles)
    .leftJoin(driveSections, and(eq(driveSections.fileId, driveFiles.id), currentText))
    .where(isNull(driveFiles.removedAt))
    .groupBy(driveFiles.id)
    .orderBy(asc(driveFiles.path), asc(driveFiles.name));
  const events = await db.select().from(driveEvents).orderBy(desc(driveEvents.at)).limit(50);
  const late = state?.lastRunAt && Date.now() - state.lastRunAt.getTime() > LATE_MS;

  return (
    <main>
      <header className="top">
        <h1>Drive sync</h1>
        <Link href="/">Home</Link>
      </header>
      {!state?.lastRunAt ? (
        <p className="muted">The script hasn’t connected yet.</p>
      ) : (
        <p className={late ? "error" : "muted"}>
          Last check {when(state.lastRunAt)}.{late && " It should run every 5 minutes. Look at Executions in the Apps Script project."}
        </p>
      )}

      <h2>Files <span className="muted small">{files.length}</span></h2>
      <ul className="runs">
        {files.map(({ file, sections }) => (
          <li key={file.id}>
            {file.url ? <a href={file.url} target="_blank" rel="noreferrer">{file.name}</a> : file.name}{" "}
            <span className="muted small">
              {[file.path, `edited ${when(file.modifiedTime)}`, sections > 0 && `${sections} sections read`, file.staleSince && "waiting to be read", file.textError && "couldn’t be read"].filter(Boolean).join(" · ")}
            </span>
          </li>
        ))}
      </ul>

      <h2>Recent activity</h2>
      {events.length === 0 && <p className="muted">Nothing yet.</p>}
      <ul className="runs">
        {events.map((e) => (
          <li key={e.key}>
            {e.action.replace(/([A-Z])/g, " $1").toLowerCase()} <strong>{e.title ?? "a file"}</strong>{" "}
            <span className="muted small">{[e.actor, e.detail, when(e.at)].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ul>
    </main>
  );
}
