import { BalanceSpace } from "@/components/balance";
import { Bar, Skeleton, times } from "@/components/skeleton";

/** The days shown with an event. */
const EVENTS = new Set([1, 3]);
const TASKS = [210, 260, 180, 290, 230, 200];

export default function Loading() {
  return (
    <Skeleton className="home">
      <section>
        <div className="week-head"><h1>This week</h1><span className="cal-step" /><span className="cal-step" /></div>
        <div className="week-scroll"><div className="week">
          {times(8, (i) => (
            <div key={i} className={`week-day${i === 1 ? " today" : ""}`}>
              <span className="week-label"><Bar width={48} /></span>
              <div className="week-events">{EVENTS.has(i) && <span className="bone event-bone" />}</div>
            </div>
          ))}
        </div></div>
      </section>
      <div className="home-columns">
        <BalanceSpace />
        <section>
          <h2>Tasks</h2>
          <div className="tasks">
            {TASKS.map((width, i) => (
              <div key={i} className="task">
                <span className="bone role-bone" />
                <span className="task-title"><Bar width={width} /></span>
                <span className="task-due"><Bar width={44} /></span>
              </div>
            ))}
          </div>
        </section>
        <section className="timeline">
          <h2>Timeline</h2>
          <ol>{times(5, (i) => <li key={i}><span className="tl-dot" /><Bar width={i % 2 ? "70%" : "90%"} /><Bar width={72} height={11} /></li>)}</ol>
        </section>
      </div>
    </Skeleton>
  );
}
