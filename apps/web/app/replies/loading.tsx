import { Bar, Skeleton, times } from "@/components/skeleton";

export default function Loading() {
  return (
    <Skeleton>
      <h1>Drafts</h1>
      <p className="muted">The agent wrote these email replies. Edit one, then send it, or put it in Gmail as a draft and finish it there.</p>
      {times(2, (i) => (
        <div key={i} className="card reply bones">
          <Bar width={220} height={18} />
          <Bar width="60%" />
          <Bar width="45%" />
          <Bar width="100%" height={150} />
          <Bar width={250} height={38} />
        </div>
      ))}
    </Skeleton>
  );
}
