import type { TestStep } from "@operations/core";

// Replays what the agent did in one wake-up, and what became of each thing it looked up.

type Call = NonNullable<TestStep["toolCalls"]>[number];
export type Verdict = "used" | "led" | "unused" | "known" | "nothing" | "refused";
export type Lookup = { asked: string; verdict: Verdict; why: string; refs: Set<string> };
export type Turn = { step: TestStep; n?: number; calls: { call: Call; lookup?: Lookup }[] };
export type Wakeup = { batch: string; input: string; related: string; fresh: string; turns: Turn[]; review: boolean };

const REF = /\b[mdtef]\d+\b/g;
/** Results start each line with the ref of what it shows. */
const LINE_REF = /^([mdtef]\d+)\b/gm;
export const isLookup = (c: Call) => c.name === "search" || c.name === "read";
const args = (c: Call) => (c.args && typeof c.args === "object" ? c.args : {}) as Record<string, unknown>;
const sourcesOf = (c: Call) => (Array.isArray(args(c).sources) ? (args(c).sources as unknown[]).filter((s): s is string => typeof s === "string") : []);
const failed = (c: Call) => c.result.startsWith("Error");

/** "search “slides” from 2026-10-10" */
export function describeCall(c: Call) {
  const { query, ref, ...rest } = args(c);
  if (c.name === "read") return `Read ${String(ref ?? "")}`;
  const options = Object.entries(rest).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(", ") : String(v)}`).join(" · ");
  return `Search ${query ? `“${String(query)}”` : "without words"}${options ? ` · ${options}` : ""}`;
}
const nameOf = (c: Call) => `${c.name.replaceAll("_", " ")}${args(c).title ? ` “${String(args(c).title)}”` : args(c).ref ? ` ${String(args(c).ref)}` : ""}`;

function judge(c: Call, before: Set<string>, later: Call[]): Lookup {
  const shown = new Set([...c.result.matchAll(LINE_REF)].map((m) => m[1]!));
  const target = c.name === "read" ? String(args(c).ref ?? "") : "";
  const fresh = new Set([...shown].filter((r) => !before.has(r)));
  const base = { asked: describeCall(c), refs: fresh };
  if (c.result.startsWith("No lookups left")) return { ...base, verdict: "refused", why: "Refused: no lookups left" };
  if (failed(c)) return { ...base, verdict: "nothing", why: "It got the request wrong" };
  if (!c.result.trim() || c.result.startsWith("Nothing found")) return { ...base, verdict: "nothing", why: "Found nothing" };
  // Reading something in full is new even if a line of it was there before.
  const counts = (r: string) => fresh.has(r) || (r === target && shown.has(r));
  const acted = later.filter((l) => !isLookup(l) && !failed(l) && [...sourcesOf(l), String(args(l).ref ?? "")].some(counts));
  if (acted.length) return { ...base, verdict: "used", why: `Used for: ${acted.map(nameOf).join(", ")}` };
  const opened = later.filter((l) => l.name === "read" && fresh.has(String(args(l).ref ?? "")));
  if (opened.length) return { ...base, verdict: "led", why: `Led it to read ${opened.map((l) => String(args(l).ref)).join(", ")}` };
  if (!fresh.size && !target) return { ...base, verdict: "known", why: "Only showed things it already had" };
  return { ...base, verdict: "unused", why: "Never cited afterwards" };
}

export function wakeups(steps: TestStep[]): Wakeup[] {
  return [...new Set(steps.map((s) => s.batch))].map((batch) => {
    const mine = steps.filter((s) => s.batch === batch);
    const input = mine.find((s) => s.text?.startsWith("Input ("))?.text?.replace(/^.*\n/, "") ?? "";
    const [, after = ""] = input.split(/\n(?:New messages|(?:Today|This week)'s messages \(already handled\)):\n/);
    const cut = after.search(/\nPossibly related \(/);
    const turns = mine.filter((s) => !s.text?.startsWith("Input ("));
    const seen = new Set(input.match(REF) ?? []);
    let n = 0;
    return {
      batch, input, review: /daily review|reflection$/.test(batch),
      fresh: (cut < 0 ? after : after.slice(0, cut)).split(/\n+(?:The (?:day|week) is over|What was said in recorded|What you did this week)/)[0]!.trim(), related: cut < 0 ? "" : after.slice(cut).trim(),
      turns: turns.map((step, i) => {
        const later = turns.slice(i + 1).flatMap((s) => s.toolCalls ?? []);
        // Everything asked for in one reply is judged by what it knew when it asked.
        const known = new Set(seen);
        const calls = (step.toolCalls ?? []).map((call) => ({ call, lookup: isLookup(call) ? judge(call, known, later) : undefined }));
        for (const { call } of calls) for (const r of call.result.match(REF) ?? []) seen.add(r);
        return { step, n: step.usage && !step.text?.startsWith("Club brief") ? ++n : undefined, calls };
      }),
    };
  });
}

export const lookupsIn = (all: Wakeup[]) => all.flatMap((w) => w.turns).flatMap((t) => t.calls).flatMap((c) => (c.lookup ? [c.lookup] : []));
