import { Bar, Skeleton, times } from "@/components/skeleton";

export default function Loading() {
  return (
    <Skeleton className="meetings">
      <div className="meetings-head"><h1>Meetings</h1></div>
      <section>
        <h2><Bar width={96} /></h2>
        <ul className="meeting-list">{times(4, (i) => <li key={i}><div className="meeting-row"><span className="bone day-bone" /><span><Bar width={[210, 170, 240, 190][i]!} height={17} /><Bar width={130} /></span></div></li>)}</ul>
      </section>
    </Skeleton>
  );
}
