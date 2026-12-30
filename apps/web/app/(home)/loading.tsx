import { BalanceSpace } from "@/components/balance";
import { ClubLinks } from "@/components/club-links";
import { Bar, Skeleton, times } from "@/components/skeleton";

/** The days shown with an event. */
const EVENTS = new Set([1, 3]);
const TaskBones = ({ widths }: { widths: number[] }) => (
  <ul>{widths.map((width) => <li key={width}><div className="task"><span className="bone day-bone" /><Bar width={width} /></div></li>)}</ul>
);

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
        <section className="meeting">
          <div className="meeting-about"><Bar width={70} /><h2><Bar width={150} height={20} /></h2><Bar width={120} /></div>
          <div>{[130, 90, 170, 110].map((width) => <div key={width} className="meeting-line"><Bar width={width} /></div>)}</div>
        </section>
        <BalanceSpace />
        <section>
          <h2>Tasks</h2>
          <div className="tasks">
            <h3><Bar width={70} /></h3>
            <div className="task-panel"><TaskBones widths={[210, 260, 180]} /></div>
            <h3><Bar width={96} /></h3>
            <div className="task-roles">
              {[[150, 190], [170, 140]].map((panels, i) => (
                <div key={i}>{panels.map((width) => <div key={width} className="task-panel"><div className="task-role"><Bar width={92} /></div><TaskBones widths={[width]} /></div>)}</div>
              ))}
            </div>
          </div>
        </section>
        <section className="timeline">
          <h2>Timeline</h2>
          <ol>{times(5, (i) => <li key={i}><span className="tl-dot" /><Bar width={i % 2 ? "70%" : "90%"} /><Bar width={72} height={11} /></li>)}</ol>
        </section>
      </div>
      <ClubLinks />
    </Skeleton>
  );
}
