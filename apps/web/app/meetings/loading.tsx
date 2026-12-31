import { Bar, Skeleton, times } from "@/components/skeleton";

export default function Loading() {
  return (
    <Skeleton className="meetings">
      <div className="meet-list">
        <div className="meetings-head"><h1>Meetings</h1></div>
        <h2><Bar width={80} /></h2>
        <ul>{times(5, (i) => <li key={i} className="meet-row"><span className="bone day-bone" /><span><Bar width={[150, 120, 170, 140, 130][i]!} height={16} /><Bar width={90} /></span></li>)}</ul>
      </div>
    </Skeleton>
  );
}
