// Turns what a tool told the agent back into rows to read. The text itself is written in lib/agent/tools.ts.

export type ResultRow = { ref: string | null; /** Where it's from, like "#officers Theo (10/9)". */ label: string; text: string };
export type ToolResult = { /** Lines that aren't about one thing. */ intro: string; rows: ResultRow[] };

const START = /^([mdtef]\d+) (.*)$/;
/** A source of an item that's older than the run, listed under "From:". */
const OLD_SOURCE = /^- (.*\(\d{1,2}\/\d{1,2}\): .*)$/;
const MESSAGE = /^(.*?\((?:\d{1,2}\/\d{1,2}|undefined)\)): ?(.*)$/;
const ITEM = /^\[((?:task|event|memory)[^\]]*)\] (.*)$/;
const DOC = /^“([^”]+)” ?(.*?): (.*)$/;

function split(ref: string | null, rest: string, sections: boolean): ResultRow {
  const item = ref && /^[tef]/.test(ref) ? ITEM.exec(rest) : null;
  if (item) return { ref, label: item[1]!, text: item[2]! };
  if (ref?.startsWith("d")) {
    const doc = DOC.exec(rest);
    if (doc) return { ref, label: [doc[1], doc[2]].filter(Boolean).join(" › "), text: doc[3]! };
    // Opening a whole file: each section's heading, then its text on the lines below.
    return sections ? { ref, label: rest, text: "" } : { ref, label: "", text: rest };
  }
  const message = MESSAGE.exec(rest);
  return message ? { ref, label: message[1]!.replace(" (undefined)", ""), text: message[2]! } : { ref, label: "", text: rest };
}

export function readResult(result: string): ToolResult {
  const intro: string[] = [], rows: ResultRow[] = [], sections = /^“[^\n]+”, \d+ sections?$/.test(result.split("\n")[0]!);
  for (const line of result.split("\n")) {
    const start = START.exec(line), old = start ? null : OLD_SOURCE.exec(line);
    if (start) rows.push(split(start[1]!, start[2]!, sections));
    else if (old) rows.push(split(null, old[1]!, false));
    else if (line === "From:") continue;
    else if (rows.length) rows.at(-1)!.text += `\n${line}`;
    else intro.push(line);
  }
  return { intro: intro.join("\n").replace(/^\((.*)\)$/m, "$1").trim(), rows: rows.map((r) => ({ ...r, text: r.text.trim() })) };
}
