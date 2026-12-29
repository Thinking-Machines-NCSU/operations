import { Bar, Skeleton, times } from "@/components/skeleton";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** A plausible spread of events, by square. */
const EVENTS = new Set([2, 4, 9, 11, 13, 16, 18, 23, 25, 30, 32]);

export default function Loading() {
  return (
    <Skeleton className="calendar">
      <div className="cal-head"><Bar width={190} height={26} /><span className="cal-step" /><span className="cal-step" /></div>
      <div className="cal-view in-month">
        <div className="cal-weekdays muted" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
        {times(5, (week) => (
          <div key={week} className="cal-week">
            <div className="cal-days">
              {times(7, (day) => {
                const event = EVENTS.has(week * 7 + day);
                return (
                  <div key={day} className={`cal-day${event ? "" : " free"}`}>
                    <div className="cal-date"><Bar width={18} /></div>
                    <div className="cal-items">{event && <span className="bone event-bone" />}</div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
