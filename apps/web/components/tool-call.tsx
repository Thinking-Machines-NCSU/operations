import type { TestStep } from "@operations/core";
import type { ReactNode } from "react";
import { readResult } from "@/lib/tool-result";
import { describeCall, isLookup } from "@/lib/wakeups";

type Call = NonNullable<TestStep["toolCalls"]>[number];

const words = (key: string) => key.replaceAll("_", " ");
const shown = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v === null ? "cleared" : typeof v === "object" ? JSON.stringify(v) : typeof v === "boolean" ? (v ? "yes" : "no") : String(v));

/** What it asked a tool to save, one line per field. */
function Asked({ args }: { args: unknown }) {
  if (!args || typeof args !== "object") return <pre className="got">{String(args)}</pre>;
  return <dl className="tool-args">{Object.entries(args).map(([k, v]) => <div key={k}><dt>{words(k)}</dt><dd>{shown(v)}</dd></div>)}</dl>;
}

/** What it was told, one row per thing. Other people's words: always plain text. */
function Told({ result, fresh }: { result: string; /** Refs it hadn't seen before. */ fresh?: Set<string> }) {
  const { intro, rows } = readResult(result);
  return (
    <>
      {intro && <p className="tool-intro">{intro}</p>}
      {rows.length > 0 && (
        <ul className="tool-rows">
          {rows.map((r, i) => (
            <li key={i} className={r.ref && fresh?.has(r.ref) ? "fresh" : undefined}>
              <code>{r.ref ?? "–"}</code>
              <div>{r.label && <div className="muted small">{r.label}</div>}{r.text && <div className="tool-text">{r.text}</div>}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** One thing the agent asked for and what came back, folded to a line. */
export function ToolCall({ call, note, fresh }: { call: Call; note?: ReactNode; fresh?: Set<string> }) {
  const failed = call.result.startsWith("Error") || call.result.startsWith("No lookups left");
  if (!isLookup(call)) {
    const title = call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>).title ?? (call.args as Record<string, unknown>).fact : null;
    return (
      <details className="tool-call">
        <summary><strong>{call.result.startsWith("Error") ? `${words(call.name)} failed` : call.result}</strong>{title ? <> {String(title)}</> : null}{failed && <span className="error small"> {call.result.replace(/^Error: /, "")}</span>}</summary>
        <Asked args={call.args} />
      </details>
    );
  }
  const n = readResult(call.result).rows.length;
  return (
    <details className="tool-call">
      <summary>{describeCall(call)} {note ?? <span className={failed ? "error small" : "muted small"}>{failed ? call.result.replace(/^Error: /, "") : n ? `${n} result${n === 1 ? "" : "s"}` : call.result.startsWith("Nothing found") ? "nothing found" : "opened"}</span>}</summary>
      <Told result={call.result} fresh={fresh} />
    </details>
  );
}
