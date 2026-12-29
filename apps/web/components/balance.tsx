import { balance, dollars } from "@/lib/openrouter";

/** Below this many dollars, it stands out. */
const LOW = 1;

/** What's left to pay for the club's agent. Nothing if it isn't set up or OpenRouter doesn't answer. */
export async function Balance() {
  const now = await balance();
  if (!now) return null;
  return <p className={`balance small ${now.left < LOW ? "error" : "muted"}`} title={`${dollars(now.spent)} spent so far`}>{dollars(now.left)} left in OpenRouter</p>;
}
