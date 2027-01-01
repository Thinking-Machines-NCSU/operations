import type { TestStep } from "@operations/core";
import { batchCost } from "./cost";
import { describeCall, isLookup, wakeups, type Verdict } from "./wakeups";

// A run's step log, arranged for reading: what each wakeup was given, what it thought, and what it did.

export type Row = { ref: string | null; label: string; text: string };
export type Card = { name: string; rows: Row[]; text: string };
export type LookedUp = { asked: string; verdict: Verdict; why: string; intro: string; rows: Row[] };
export type Did = { what: string; title: string; failed: boolean; args: [string, string][] };
export type Step = { thinking: string; lookups: LookedUp[]; did: Did[]; said: string; error: string; cost?: number };
export type WakeupView = {
  key: string; day: string; time: string; where: string; review: boolean; cost?: number;
  messages: Row[]; cards: Card[]; steps: Step[];
  /** Everything it thought about or gave as a source. */
  cited: string[];
};

const REF_LINE = /^([mdtef]\d+) (.*)$/;
const MESSAGE = /^(.*?) \((?:\w{3} )?(?:\d{4}-\d\d-\d\d (\d+:\d\d [AP]M)|(\d{1,2}\/\d{1,2})|undefined)\): ?(.*)$/;
const ITEM = /^\[([^\]]+)\] (.*)$/;
const DOC = /^(“[^”]+”.*?): (.*)$/;
/** The headings in the agent's input, written in lib/agent/test-run.ts, and what to call each. */
const HEADINGS: [RegExp, string][] = [
  [/^Officers:$/, "Officers"],
  [/^Current items:$/, "Tasks, events and memories"],
  [/^Standing rules .*:$/, "Standing rules"],
  [/^Everything else:$/, "Tasks, events and memories"],
  [/^Earlier messages .*:$/, "Earlier messages"],
  [/^It is now /, "Time"],
  [/^New messages:$/, "New"],
  [/^(Today|This week)'s messages .*:$/, "Messages it's reviewing"],
  [/^Possibly related .*:$/, "Related, added automatically"],
  [/^Background only.*:$/, "Background"],
  [/^Deleted by officers:$/, "Deleted by officers"],
  [/^On the list for the next officer meeting:$/, "Officer meeting list"],
  [/^The (day|week) is over/, "What it was asked"],
];

/** Emails from outside come with a bar on every line, so the agent can tell them from its instructions. */
const unquote = (text: string) => (/^\s*\|/.test(text) ? text.replace(/^[ \t]*\| ?/gm, "") : text);

function rowsOf(text: string): { rows: Row[]; rest: string } {
  const rows: Row[] = [], rest: string[] = [];
  for (const line of text.split("\n")) {
    const start = REF_LINE.exec(line);
    if (!start) { if (rows.length) rows.at(-1)!.text += `\n${line}`; else rest.push(line); continue; }
    const ref = start[1]!, body = start[2]!;
    const item = /^[tef]/.test(ref) ? ITEM.exec(body) : null, message = item ? null : MESSAGE.exec(body), doc = item || message ? null : DOC.exec(body);
    if (item) rows.push({ ref, label: item[1]!, text: item[2]! });
    // Drive changes carry their time twice.
    else if (message) rows.push({ ref, label: [message[1]!.replace(/, \w{3}, \d+\/\d+, [\d:]+ [AP]M/, "").replace(/ \?$/, ""), message[2]?.toLowerCase() ?? message[3]].filter(Boolean).join(" · "), text: message[4]! });
    else if (doc) rows.push({ ref, label: doc[1]!, text: doc[2]! });
    else rows.push({ ref, label: "", text: body });
  }
  return { rows: rows.map((r) => ({ ...r, text: unquote(r.text).trim() })), rest: rest.join("\n").trim() };
}

function cardsOf(input: string): Card[] {
  const found: { name: string; lines: string[] }[] = [{ name: "Date and meetings", lines: [] }];
  for (const line of input.split("\n")) {
    const name = HEADINGS.find(([re]) => re.test(line))?.[1];
    if (!name) found.at(-1)!.lines.push(line);
    else found.push({ name, lines: name === "What it was asked" || name === "Time" ? [line] : [] });
  }
  const cards = new Map<string, Card>();
  for (const { name, lines } of found) {
    const { rows, rest } = rowsOf(lines.join("\n")), had = cards.get(name);
    if (had) { had.rows.push(...rows); had.text = [had.text, rest].filter(Boolean).join("\n\n"); } else cards.set(name, { name, rows, text: rest });
  }
  return [...cards.values()].filter((c) => c.rows.length || c.text);
}

const words = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v === null ? "cleared" : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));
const REFS = /\b[mdtef]\d+\b/g;
/** Where it came from: the channels, or the kind of source. */
function whereOf(messages: Row[], batch: string) {
  if (/outside email$/.test(batch)) return "Review of outside email";
  if (/daily review$/.test(batch)) return "Daily review";
  if (/reflection$/.test(batch)) return "Weekly look back";
  if (/, email$/.test(batch)) return "Email";
  const from = messages.map((m) => /^(#\S+|Google Drive|Linear|GitHub|Email)/.exec(m.label)?.[1]).filter((w): w is string => !!w);
  return [...new Set(from)].join(", ") || "Messages";
}

export function runView(steps: TestStep[]): WakeupView[] {
  let brief = "";
  return wakeups(steps).map((w) => {
    const written = w.turns.find((t) => t.step.text?.startsWith("Club brief"))?.step.text;
    if (written) brief = written.slice(written.indexOf("\n") + 1);
    const all = cardsOf(w.input), messages = all.find((c) => c.name === "New")?.rows ?? [];
    // An update only names the item by its ref: say what it is.
    const titles = new Map(all.flatMap((c) => c.rows).filter((r) => r.ref && /^[tef]/.test(r.ref)).map((r) => [r.ref, r.text.split(/ \(| \| notes:/)[0]!]));
    for (const { call } of w.turns.flatMap((t) => t.calls)) {
      const made = /^Created \w+ ([tef]\d+)/.exec(call.result)?.[1], title = (call.args as { title?: unknown } | null)?.title;
      if (made && typeof title === "string") titles.set(made, title);
    }
    // A summary is already in the message it sums up.
    const turns = w.turns.filter((t) => !t.step.text?.startsWith("Club brief") && !(t.step.text?.startsWith("Doc summary") && !t.step.error));
    const view: Step[] = turns.map(({ step, calls }) => ({
      thinking: step.reasoning?.trim() ?? "", said: step.text ?? "", error: step.error ?? "", cost: step.usage?.cost,
      lookups: calls.flatMap(({ call, lookup }) => {
        if (!lookup) return [];
        const { rows, rest } = rowsOf(call.result);
        return [{ asked: describeCall(call), verdict: lookup.verdict, why: lookup.why, intro: rows.length || lookup.verdict !== "nothing" ? rest : "", rows }];
      }),
      did: calls.filter((c) => !isLookup(c.call)).map(({ call }) => {
        const args = (call.args && typeof call.args === "object" ? call.args : {}) as Record<string, unknown>, failed = call.result.startsWith("Error");
        const { title, fact, ...rest } = args;
        return { what: failed ? `${call.name.replaceAll("_", " ")} failed: ${call.result.replace(/^Error: ?/, "")}` : call.result, title: String(title ?? fact ?? titles.get(/^(?:Updated|Deleted) (?:\w+ )?([tef]\d+)/.exec(call.result)?.[1] ?? "") ?? ""), failed, args: Object.entries(rest).map(([k, v]): [string, string] => [k.replaceAll("_", " "), words(v)]) };
      }),
    }));
    const cited = new Set(view.flatMap((s) => [s.thinking, s.said, ...s.did.flatMap((d) => d.args.map(([, v]) => v))]).flatMap((t) => t.match(REFS) ?? []));
    return {
      key: w.batch, day: w.batch.slice(0, 10), time: /\d+:\d\d [AP]M/.exec(w.batch)?.[0].toLowerCase() ?? "End of day", where: whereOf(messages, w.batch), review: w.review,
      cost: batchCost(w.turns.map((t) => t.step)).cost, messages, steps: view, cited: [...cited],
      cards: [...all.filter((c) => c.name !== "New"), ...(brief ? [{ name: written ? "Club brief, rewritten here" : "Club brief", rows: [], text: brief }] : [])],
    };
  });
}
