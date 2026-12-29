import { Bar, Skeleton, times } from "@/components/skeleton";

/** For pages without their own. */
export default function Loading() {
  return (
    <Skeleton>
      <Bar width={200} height={28} />
      {times(3, (i) => <div key={i} className="card reply bones"><Bar width="50%" height={18} /><Bar width="90%" /><Bar width="70%" /></div>)}
    </Skeleton>
  );
}
