import type { Capture, ClubItem } from "@operations/core";
import Link from "next/link";
import type { ReactNode } from "react";
import { changesOnly } from "@/lib/drive/text";
import type { SourceContext } from "@/lib/sources";
import { clubToday, dueLabel, longDay, postedAt, timeRange } from "./dates";
import { ItemActions } from "./item-actions";
import { ROLE_LABELS } from "./roles";
import { Sidebar } from "./sidebar";

const APP: Record<Capture["source"], string | null> = {
  discord_channel: "Discord", google_drive: "Drive", gmail: "Gmail", calendar: "Google Calendar", manual: null,
};
/** Long emails and docs start folded. */
const FOLD_AT = 900;

const textOf = (capture: Capture) => changesOnly(capture.text).trim();

/** Other people's words: always plain text. */
function LongText({ text }: { text: string }) {
  if (text.length <= FOLD_AT) return <div className="source-text">{text}</div>;
  const space = text.lastIndexOf(" ", FOLD_AT);
  const at = space > 0 ? space : FOLD_AT;
  return (
    <>
      <div className="source-text">{text.slice(0, at)}</div>
      <details><summary>Show the rest</summary><div className="source-text">{text.slice(at).trimStart()}</div></details>
    </>
  );
}

const Head = ({ capture }: { capture: Capture }) => (
  <div className="source-head"><strong>{capture.author ?? capture.context ?? "Unknown"}</strong><span className="muted">{postedAt(capture.postedAt)}</span></div>
);

const Nearby = ({ title, messages }: { title: string; messages: Capture[] }) => messages.length > 0 && (
  <details>
    <summary>{title}</summary>
    {messages.map((m) => <div key={m.id} className="nearby"><Head capture={m} /><LongText text={textOf(m)} /></div>)}
  </details>
);

function Source({ context: { capture, before, after, docNow } }: { context: SourceContext }) {
  const app = APP[capture.source];
  const text = textOf(capture);
  return (
    <li className="source">
      <Nearby title="Show what came before" messages={before} />
      <Head capture={capture} />
      {capture.author && capture.context && <div className="muted small">{capture.context}</div>}
      <LongText text={text} />
      <Nearby title="Show what came after" messages={after} />
      {docNow && docNow.text.trim() !== text && <details><summary>How this part reads now</summary><LongText text={docNow.text.trim()} /></details>}
      {capture.url && <a href={capture.url} target="_blank" rel="noreferrer">{app ? `Open in ${app}` : "Open the original"}</a>}
    </li>
  );
}

/** One task or event, with everything it came from. */
export function ItemSidebar({ item, sources, closeHref, onCalendar = false, children }: { item: ClubItem; sources: SourceContext[]; closeHref: string; /** Already on the Calendar page, so there's no link to it. */ onCalendar?: boolean; /** Shown above the sources. */ children?: ReactNode }) {
  const isEvent = item.kind === "event";
  const facts = [
    item.done && "Done",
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
            {facts.map((f) => <span key={String(f)} className="muted">{f}</span>)}
          </div>
        </div>
        {item.notes && <p className="item-notes">{item.notes}</p>}
        {children}
        <section>
          <h3>{sources.length > 1 ? `Where this came from (${sources.length})` : "Where this came from"}</h3>
          {sources.length ? <ul className="sources">{sources.map((s) => <Source key={s.capture.id} context={s} />)}</ul> : <p className="muted">No source was saved for this.</p>}
        </section>
      </div>
      <div className="sidebar-actions">
        {isEvent && item.date && !onCalendar && <Link className="button" href={`/calendar?date=${item.date}&item=${item.id}`}>Open in calendar</Link>}
        <ItemActions id={item.id} done={isEvent ? null : item.done} closeHref={closeHref} />
      </div>
    </Sidebar>
  );
}
