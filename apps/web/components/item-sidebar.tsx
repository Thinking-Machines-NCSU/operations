import type { Capture, ClubItem } from "@operations/core";
import Link from "next/link";
import { changesOnly } from "@/lib/drive/text";
import { clubToday, dueLabel, longDay, postedAt, timeRange } from "./dates";
import { DeleteButton } from "./delete-button";
import { ROLE_LABELS } from "./roles";
import { Sidebar } from "./sidebar";

const APP: Record<Capture["source"], string | null> = {
  discord_channel: "Discord", google_drive: "Drive", gmail: "Gmail", calendar: "Google Calendar", manual: null,
};
/** Long emails and docs start folded. */
const FOLD_AT = 900;

function Source({ source }: { source: Capture }) {
  const text = changesOnly(source.text).trim();
  const app = APP[source.source];
  const cut = text.length > FOLD_AT ? text.lastIndexOf(" ", FOLD_AT) : -1;
  const at = cut > 0 ? cut : FOLD_AT;
  return (
    <li className="source">
      <div className="source-head"><strong>{source.author ?? source.context ?? "Unknown"}</strong><span className="muted">{postedAt(source.postedAt)}</span></div>
      {source.author && source.context && <div className="muted small">{source.context}</div>}
      {text.length > FOLD_AT ? (
        <>
          <div className="source-text">{text.slice(0, at)}</div>
          <details><summary>Show the rest</summary><div className="source-text">{text.slice(at).trimStart()}</div></details>
        </>
      ) : <div className="source-text">{text}</div>}
      {source.url && <a href={source.url} target="_blank" rel="noreferrer">{app ? `Open in ${app}` : "Open the original"}</a>}
    </li>
  );
}

/** One task or event, with everything it came from. */
export function ItemSidebar({ item, sources, closeHref }: { item: ClubItem; sources: Capture[]; closeHref: string }) {
  const isEvent = item.kind === "event";
  const facts = [
    item.date && (isEvent ? longDay(item.date) : `Due ${dueLabel(item.date, clubToday()).replace(/^(Today|Tomorrow|Late)/, (w) => w.toLowerCase())}`),
    item.startTime && timeRange(item.startTime, item.endTime),
    item.location,
    item.assignee,
  ].filter(Boolean);
  return (
    <Sidebar label={isEvent ? "Event" : "Task"} closeHref={closeHref} from={`item-${item.id}`}>
      <div className="sidebar-body" key={item.id}>
        <div>
          <h2>{item.title}</h2>
          <div className="facts">
            {item.role && <span className={`role role-${item.role}`}>{ROLE_LABELS[item.role]}</span>}
            {facts.map((f) => <span key={f} className="muted">{f}</span>)}
          </div>
        </div>
        {item.notes && <p className="item-notes">{item.notes}</p>}
        <section>
          <h3>{sources.length > 1 ? `Where this came from (${sources.length})` : "Where this came from"}</h3>
          {sources.length ? <ul className="sources">{sources.map((s) => <Source key={s.id} source={s} />)}</ul> : <p className="muted">No source was saved for this.</p>}
        </section>
      </div>
      <div className="sidebar-actions">
        {isEvent && item.date && <Link className="button" href={`/calendar?month=${item.date.slice(0, 7)}&event=${item.id}`}>Open in calendar</Link>}
        <DeleteButton id={item.id} closeHref={closeHref} />
      </div>
    </Sidebar>
  );
}
