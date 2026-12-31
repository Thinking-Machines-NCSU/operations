import { Fragment, type ReactNode } from "react";

/** The marks Discord understands inside a line. The first that fits wins, so ** comes before *. */
const MARKS: [RegExp, (inside: ReactNode, raw: string) => ReactNode][] = [
  [/`([^`\n]+)`/, (_, raw) => <code>{raw}</code>],
  [/\*\*(.+?)\*\*(?!\*)/, (inside) => <strong>{inside}</strong>],
  [/__(.+?)__/, (inside) => <u>{inside}</u>],
  [/~~(.+?)~~/, (inside) => <s>{inside}</s>],
  [/\*([^*\s](?:[^*\n]*[^*\s])?)\*/, (inside) => <em>{inside}</em>],
  [/(?<!\w)_([^_\s](?:[^_\n]*[^_\s])?)_(?!\w)/, (inside) => <em>{inside}</em>],
  [/(https?:\/\/[^\s<>]+)/, (_, raw) => <span className="link">{raw}</span>],
];

function inline(text: string): ReactNode {
  let first: { at: number; length: number; node: ReactNode } | null = null;
  for (const [mark, show] of MARKS) {
    const m = mark.exec(text);
    if (m && (!first || m.index < first.at)) {
      const literal = mark === MARKS[0]![0] || mark === MARKS.at(-1)![0];
      first = { at: m.index, length: m[0].length, node: show(literal ? null : inline(m[1]!), m[1]!) };
    }
  }
  if (!first) return text;
  return <>{text.slice(0, first.at)}{first.node}{inline(text.slice(first.at + first.length))}</>;
}

/** A post the way Discord shows it. */
export function discordText(text: string): ReactNode {
  return text.split("\n").map((line, i) => {
    const heading = /^(#{1,3})\s+(.+)/.exec(line), bullet = /^(\s*)[-*]\s+(.+)/.exec(line), quote = /^>\s+(.*)/.exec(line);
    return (
      <Fragment key={i}>
        {i > 0 && "\n"}
        {heading ? <strong className={`h${heading[1]!.length}`}>{inline(heading[2]!)}</strong> : bullet ? <>{bullet[1]}• {inline(bullet[2]!)}</> : quote ? <span className="quote">{inline(quote[1]!)}</span> : inline(line)}
      </Fragment>
    );
  });
}
