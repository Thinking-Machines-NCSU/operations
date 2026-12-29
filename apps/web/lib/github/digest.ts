import type { Capture } from "@operations/core";
import { isUnknownOnGitHub } from "./ingest";

// Turns two weeks of GitHub events into one line per repo for the daily brief. Code does the counting, not the model.

const MAX_REPOS = 15, MAX_FILES = 6;
type Ref = { ref: string; capture: Capture };

export const repoOf = (c: Pick<Capture, "context">) => /^GitHub ([\w.-]+)/.exec(c.context ?? "")?.[1] ?? "";
export const isSummary = (c: Pick<Capture, "externalRef">) => (c.externalRef ?? "").startsWith("summary:");
const isPush = (c: Capture) => (c.externalRef ?? "").startsWith("push:");
const day = (d: Date) => d.toLocaleDateString("en-US", { timeZone: "America/New_York", month: "numeric", day: "numeric" });
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : what === "push" ? "es" : "s"}`;

/** Most recently active first, so a busy new repo always comes before a quiet old one. `refs` are oldest first. */
export function repoLines(refs: Ref[]) {
  const repos = new Map<string, Ref[]>();
  // Strangers can open issues on a public repo, so those don't count as the club's work.
  for (const r of [...refs].reverse()) if (!isUnknownOnGitHub(r.capture) && repoOf(r.capture)) repos.set(repoOf(r.capture), [...(repos.get(repoOf(r.capture)) ?? []), r]);
  const active = [...repos].map(([repo, all]) => ({ repo, events: all.filter((r) => !isSummary(r.capture)), summary: all.find((r) => isSummary(r.capture)) })).filter((r) => r.events.length)
    .sort((a, b) => b.events[0]!.capture.postedAt!.getTime() - a.events[0]!.capture.postedAt!.getTime());
  const lines = active.slice(0, MAX_REPOS).map(({ repo, events, summary }) => {
    const pushes = events.filter((r) => isPush(r.capture)), others = events.length - pushes.length, newest = pushes[0]?.capture.text ?? events[0]!.capture.text;
    const people = [...new Set(events.map((r) => r.capture.author).filter(Boolean))];
    const files = [...new Set(pushes.flatMap((r) => /^Files: (.*?)(?: and \d+ more)?$/m.exec(r.capture.text)?.[1]?.split(", ") ?? []))];
    const did = [pushes.length ? plural(pushes.length, "push") : "", others ? plural(others, "other update") : ""].filter(Boolean).join(", ");
    const what = summary ? `Last summary (${day(summary.capture.postedAt!)}): ${summary.capture.text.replace(/\s+/g, " ")}`
      : [files.length ? `Files: ${files.slice(0, MAX_FILES).join(", ")}${files.length > MAX_FILES ? ` and ${files.length - MAX_FILES} more` : ""}.` : "", `Latest: “${(/^- (.*)$/m.exec(newest)?.[1] ?? newest.split("\n")[0]!).slice(0, 160)}”`].filter(Boolean).join(" ");
    return `${(summary ?? events[0]!).ref} ${repo}: ${people.join(", ") || "someone"}, ${did}, last ${day(events[0]!.capture.postedAt!)}. ${what}`;
  });
  if (active.length > MAX_REPOS) lines.push(`${active.length - MAX_REPOS} other projects were active.`);
  return lines.join("\n");
}
