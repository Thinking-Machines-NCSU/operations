import type { SourceMessage, SourceView } from "./item-details";

/** Long emails and docs start folded. */
const FOLD_AT = 900;

/** Other people's words: always plain text. */
function LongText({ text }: { text: string }) {
  if (text.length <= FOLD_AT) return <div className="source-text">{text}</div>;
  const space = text.lastIndexOf(" ", FOLD_AT);
  const at = space > 0 ? space : FOLD_AT;
  return (
    <>
      <div className="source-text">{text.slice(0, at)}</div>
      <details><summary>Show the rest</summary><div className="source-text">{text.slice(at).trimStart()}</div></details>
    </>
  );
}

const Head = ({ message }: { message: SourceMessage }) => (
  <div className="source-head"><strong>{message.from}</strong><span className="muted">{message.at}</span></div>
);

const Nearby = ({ title, messages }: { title: string; messages: SourceMessage[] }) => messages.length > 0 && (
  <details>
    <summary>{title}</summary>
    {messages.map((m) => <div key={m.id} className="nearby"><Head message={m} /><LongText text={m.text} /></div>)}
  </details>
);

const Source = ({ source }: { source: SourceView }) => (
  <li className="source">
    <Nearby title="Show what came before" messages={source.before} />
    <Head message={source} />
    {source.context && <div className="muted small">{source.context}</div>}
    <LongText text={source.text} />
    <Nearby title="Show what came after" messages={source.after} />
    {source.now && <details><summary>How this part reads now</summary><LongText text={source.now} /></details>}
    {source.url && <a href={source.url} target="_blank" rel="noreferrer">{source.app ? `Open in ${source.app}` : "Open the original"}</a>}
  </li>
);

export const SourceList = ({ sources }: { sources: SourceView[] }) => <ul className="sources">{sources.map((s) => <Source key={s.id} source={s} />)}</ul>;
