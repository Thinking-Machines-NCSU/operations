import type { Capture, ClubItem } from "@operations/core";
import type { ReactNode } from "react";
import { changesOnly } from "@/lib/drive/text";

const ROLE_LABELS: Record<string, string> = {
  president: "President", researcher: "Research", treasurer: "Treasurer",
  content_creator: "Content", marketing: "Marketing", events: "Events",
};
const when = (d: Date | null) =>
  d ? d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** A task, event or memory, plus a hover card showing the messages and doc sections it came from. */
export function ClubItemRow({ item, sources, children }: { item: ClubItem; sources: Capture[]; children?: ReactNode }) {
  const meta = [
    item.kind === "task" && item.date && `due ${item.date}`,
    item.kind === "event" && item.date && `${item.date}${item.startTime ? ` ${item.startTime}${item.endTime ? `–${item.endTime}` : ""}` : ""}`,
    item.kind === "event" && item.calendar && `${item.calendar}’ calendar`,
    item.location,
    item.role && ROLE_LABELS[item.role],
    item.assignee,
  ].filter(Boolean);
  return (
    <li className={`item${item.deletedAt ? " deleted" : ""}${item.done ? " done" : ""}`} tabIndex={0}>
      {children}
      <span className="ref">{item.ref}</span> {item.title}
      {meta.length > 0 && <span className="muted small"> · {meta.join(" · ")}</span>}
      {item.notes && <div className="small muted notes">{item.notes}</div>}
      <div className="source-card" role="tooltip">
        <div className="small muted">From {sources.length} source{sources.length === 1 ? "" : "s"}</div>
        {sources.map((s) => (
          <blockquote key={s.id}>
            <div className="small"><strong>{s.author}</strong> <span className="muted">{s.context} · {when(s.postedAt)}</span></div>
            <div className="msg">{changesOnly(s.text)}</div>
            {s.url && <a className="small" href={s.url} target="_blank" rel="noreferrer">{s.source === "google_drive" ? "Open in Drive" : s.source === "gmail" ? "Open in Gmail" : s.source === "calendar" ? "Open in Google Calendar" : s.source === "github" ? "Open in GitHub" : "Open in Discord"}</a>}
          </blockquote>
        ))}
      </div>
    </li>
  );
}
