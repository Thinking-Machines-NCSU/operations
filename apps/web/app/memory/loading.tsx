import { Bar, Skeleton, times } from "@/components/skeleton";

const WIDTHS = ["70%", "85%", "55%", "78%", "62%"];

export default function Loading() {
  return (
    <Skeleton>
      <h1>What the agent knows</h1>
      <p className="muted">Hover an item to see where it came from. If something is wrong, delete it and the agent won&apos;t add it back.</p>
      {["Memory", "Tasks", "Calendar"].map((title) => (
        <section key={title} className="group">
          <h2>{title}</h2>
          <ul className="items">{times(5, (i) => <li key={i} className="item"><Bar width={WIDTHS[i]!} /></li>)}</ul>
        </section>
      ))}
    </Skeleton>
  );
}
