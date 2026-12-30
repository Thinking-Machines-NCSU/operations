"use client";
import Link from "next/link";
import { dueLabel, longDay, timeRange } from "./dates";
import { useItemDetails, type SourceMessage, type SourceView } from "./item-details";
import { useItems } from "./items";
import { RoleIcon } from "./role-icon";
import { ROLE_LABELS } from "./roles";
import { Sharing } from "./sharing";
import { Sidebar } from "./sidebar";
import { Bar } from "./skeleton";

/** Long emails and docs start folded. */
const FOLD_AT = 900;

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

const Head = ({ message }: { message: SourceMessage }) => (
  <div className="source-head"><strong>{message.from}</strong><span className="muted">{message.at}</span></div>
);

const Nearby = ({ title, messages }: { title: string; messages: SourceMessage[] }) => messages.length > 0 && (
  <details>
    <summary>{title}</summary>
    {messages.map((m) => <div key={m.id} className="nearby"><Head message={m} /><LongText text={m.text} /></div>)}
  </details>
);

const Source = ({ source }: { source: SourceView }) => (
  <li className="source">
    <Nearby title="Show what came before" messages={source.before} />
    <Head message={source} />
    {source.context && <div className="muted small">{source.context}</div>}
    <LongText text={source.text} />
    <Nearby title="Show what came after" messages={source.after} />
    {source.now && <details><summary>How this part reads now</summary><LongText text={source.now} /></details>}
    {source.url && <a href={source.url} target="_blank" rel="noreferrer">{source.app ? `Open in ${source.app}` : "Open the original"}</a>}
  </li>
);

/** The open item's sidebar, if one is open. */
export function ItemPanel({ today, onCalendar = false }: { today: string; /** Shows who can see an event, and no link to the Calendar page. */ onCalendar?: boolean }) {
  const { openId } = useItems();
  return openId && <Panel key={openId} id={openId} today={today} onCalendar={onCalendar} />;
}

/** One task or event. What the page already knows shows at once, and where it came from follows. */
function Panel({ id, today, onCalendar }: { id: string; today: string; onCalendar: boolean }) {
  const { items, close, markDone, remove } = useItems();
  const { details, failed, reload } = useItemDetails(id);
  const item = items.find((i) => i.id === id) ?? details?.item;
  if (!item && details === null) return null;
  const sources = details?.sources;
  const waiting = failed ? <p className="muted">This didn&apos;t load. <button type="button" onClick={() => void reload()}>Try again</button></p> : (
    <div className="bones" aria-busy="true">
      <span className="sr-only" role="status">Loading</span>
      <Bar width="45%" /><Bar width="100%" /><Bar width="90%" /><Bar width="60%" />
    </div>
  );
  if (!item) return <Sidebar label="" onClose={close} from={`item-${id}`}><div className="sidebar-body">{!failed && <Bar width="75%" height={26} />}{waiting}</div></Sidebar>;

  const isEvent = item.kind === "event";
  const facts = [
    item.done && "Done",
    item.date && (isEvent ? longDay(item.date) : `Due ${dueLabel(item.date, today).replace(/^(Today|Tomorrow|Late)/, (w) => w.toLowerCase())}`),
    item.startTime && timeRange(item.startTime, item.endTime),
    item.location,
    item.assignee,
  ].filter(Boolean);
  return (
    <Sidebar label={isEvent ? "Event" : "Task"} onClose={close} from={`item-${id}`}>
      <div className="sidebar-body">
        <div>
          <h2>{item.title}</h2>
          <div className="facts">
            {item.role && <span className={`role role-${item.role}`}><RoleIcon role={item.role} size={16} />{ROLE_LABELS[item.role]}</span>}
            {facts.map((f) => <span key={String(f)} className="muted">{f}</span>)}
          </div>
        </div>
        {item.notes && <p className="item-notes">{item.notes}</p>}
        {onCalendar && isEvent && <Sharing id={id} calendar={item.calendar} status={details?.sharing ?? null} onSaved={reload} />}
        <section>
          <h3>{sources && sources.length > 1 ? `Where this came from (${sources.length})` : "Where this came from"}</h3>
          {!sources ? waiting : sources.length ? <ul className="sources">{sources.map((s) => <Source key={s.id} source={s} />)}</ul> : <p className="muted">No source was saved for this.</p>}
        </section>
      </div>
      <div className="sidebar-actions">
        {isEvent && item.date && !onCalendar && <Link className="button" href={`/calendar?date=${item.date}&item=${id}`}>Open in calendar</Link>}
        {!isEvent && <button type="button" className={item.done ? undefined : "primary"} onClick={() => markDone(item, !item.done)}>{item.done ? "Not done yet" : "Mark done"}</button>}
        <button type="button" onClick={() => remove(item)}>Delete</button>
      </div>
    </Sidebar>
  );
}
