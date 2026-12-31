"use client";
import Link from "next/link";
import { dueWords, longDay, timeRange } from "./dates";
import { DraftPanel } from "./draft/panel";
import { StartDraft } from "./draft/start-draft";
import { useItemDetails } from "./item-details";
import { SourceList } from "./item-sources";
import { useItems } from "./items";
import { MeetingPanel } from "./meeting/panel";
import { StartPage } from "./meeting/start-page";
import { RoleIcon } from "./role-icon";
import { ROLE_LABELS } from "./roles";
import { Sharing } from "./sharing";
import { Sidebar } from "./sidebar";
import { Bar } from "./skeleton";

/** The open item's sidebar. A meeting with a page and a task with a draft open wide instead. */
export function ItemPanel({ today, onCalendar = false }: { today: string; /** Shows who can see an event, and no link to the Calendar page. */ onCalendar?: boolean }) {
  const { openId, hasPage, drafts } = useItems();
  if (openId && hasPage(openId)) return <MeetingPanel key={openId} id={openId} today={today} />;
  if (openId && drafts[openId]) return <DraftPanel key={openId} id={openId} today={today} />;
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
    item.date && (isEvent ? longDay(item.date) : dueWords(item.date, today)),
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
        {(item.notes || !isEvent) && (
          <section>
            <h3>Notes</h3>
            {item.notes ? <p className="item-notes">{item.notes}</p> : <p className="muted">No notes yet.</p>}
          </section>
        )}
        {!isEvent && !item.done && <StartDraft id={id} />}
        {onCalendar && isEvent && <Sharing id={id} calendar={item.calendar} status={details?.sharing ?? null} onSaved={reload} />}
        <section className="sidebar-last">
          <h3>{sources && sources.length > 1 ? `Sources (${sources.length})` : "Sources"}</h3>
          {!sources ? waiting : sources.length ? <SourceList sources={sources} /> : <p className="muted">No source was saved for this.</p>}
        </section>
      </div>
      <div className="sidebar-actions">
        {isEvent && item.date && <StartPage id={id} date={item.date} calendar={item.calendar} />}
        {isEvent && item.date && !onCalendar && <Link className="button" href={`/calendar?date=${item.date}&item=${id}`}>Open in calendar</Link>}
        {!isEvent && <button type="button" className={item.done ? undefined : "primary"} onClick={() => markDone(item, !item.done)}>{item.done ? "Not done yet" : "Mark done"}</button>}
        <button type="button" onClick={() => remove(item)}>Delete</button>
      </div>
    </Sidebar>
  );
}
