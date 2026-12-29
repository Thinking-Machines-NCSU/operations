import { balance, dollars, hasBalance, spent, type Balance } from "@/lib/openrouter";
import { Menu } from "./menu";
import { Bar } from "./skeleton";

/** Below this many dollars left, or past this much of the month's budget, it stands out. */
const LOW = 1, NEAR_BUDGET = 0.8;
const isLow = (b: Balance) => b.left < LOW;

const AddCredits = () => <a className="add-credits" href="https://openrouter.ai/settings/credits" target="_blank" rel="noreferrer">Add credits</a>;
const Left = ({ now, where = "" }: { now: Balance; where?: string }) => <p className="balance-left"><strong>{dollars(now.left)}</strong>left{where}</p>;

/** What's left to pay for the club's agent, on Home. Nothing if it isn't set up or OpenRouter doesn't answer. */
export async function BalanceCard() {
  const [now, { month, budget }] = await Promise.all([balance(), spent()]);
  if (!now) return null;
  return (
    <section className={`balance${isLow(now) ? " low" : ""}`}>
      <h2>Agent balance</h2>
      <Left now={now} />
      {month !== null && (
        <>
          <div className={`balance-bar${month >= budget * NEAR_BUDGET ? " near" : ""}`} aria-hidden="true"><span style={{ width: `${Math.min(100, (month / budget) * 100)}%` }} /></div>
          <p className="muted">{dollars(month)} of {dollars(budget)} spent this month</p>
        </>
      )}
      {isLow(now) && <AddCredits />}
    </section>
  );
}

/** Holds the card's place while it loads. */
export const BalanceSpace = () => hasBalance() && (
  <section className="balance" aria-hidden="true">
    <h2>Agent balance</h2>
    <p className="balance-left"><Bar width={96} height={25} /></p>
    <div className="balance-bar" />
    <p><Bar width={140} /></p>
  </section>
);

/** The same in the top bar, for the other pages. */
export async function BalanceMenu() {
  const [now, { today, week, month }] = await Promise.all([balance(), spent()]);
  if (!now) return null;
  const periods = ([["Spent today", today], ["Spent this week", week], ["Spent this month", month]] as const).filter(([, n]) => n !== null);
  return (
    <Menu className={`balance-menu${isLow(now) ? " low" : ""}`} label={`Agent balance: ${dollars(now.left)} left`} button={
      <>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h12v4M3 7v10a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2zM16 14h.01" /></svg>
        {dollars(now.left)}
      </>
    }>
      <Left now={now} where=" in OpenRouter" />
      {periods.length > 0 && <dl>{periods.map(([name, n]) => <div key={name} style={{ display: "contents" }}><dt>{name}</dt><dd>{dollars(n!)}</dd></div>)}</dl>}
      <AddCredits />
    </Menu>
  );
}
