"use client";
import Image from "next/image";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { DraftView } from "@/lib/drafts/view";
import clubLogo from "../agent.png";
import { activityTime } from "../dates";
import { discordText } from "./discord-text";

/** What each place takes, in characters. */
const LONGEST: Record<DraftView["kind"], number> = { email: 10_000, discord: 2000, instagram: 2200 };
type Writing = { view: DraftView; text: string; onChange: (text: string) => void; /** It's on its way or gone. */ fixed: boolean };

/** The words themselves, written right where they'll show. */
function Words({ view, text, onChange, fixed, label, onFocus, onBlur, focus = false }: Writing & { label: string; onFocus?: () => void; onBlur?: () => void; focus?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => { el.style.height = "auto"; el.style.height = `${el.scrollHeight}px`; };
    fit();
    // Lines wrap differently when the width changes.
    let width = el.offsetWidth;
    const watch = new ResizeObserver(() => { if (el.offsetWidth !== width) { width = el.offsetWidth; fit(); } });
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, fixed]);
  if (fixed) return <div className="words">{text}</div>;
  return <textarea ref={ref} className="words" rows={1} aria-label={label} placeholder="Write it here" value={text} autoFocus={focus} maxLength={LONGEST[view.kind]} onChange={(e) => onChange(e.target.value)} onFocus={onFocus} onBlur={onBlur} />;
}

function Email(w: Writing) {
  const { subject, to, cc, thread } = w.view.email!;
  const answering = thread.find((m) => m.answering), before = thread.filter((m) => !m.answering);
  const message = (m: typeof thread[number]) => (
    <>
      <p>{m.author}, {activityTime(new Date(m.at))}{m.url && <> · <a href={m.url} target="_blank" rel="noreferrer">Open in Gmail</a></>}</p>
      <div>{m.text}</div>
    </>
  );
  return (
    <div className="as-email">
      <h4>{subject}</h4>
      <dl><dt>To</dt><dd>{to.join(", ")}</dd>{cc.length > 0 && <><dt>Cc</dt><dd>{cc.join(", ")}</dd></>}</dl>
      <Words {...w} label="Email" />
      {answering && <blockquote>{message(answering)}</blockquote>}
      {before.length > 0 && <details><summary>{before.length === 1 ? "1 earlier email" : `${before.length} earlier emails`}</summary>{before.map((m) => <blockquote key={m.at + m.author}>{message(m)}</blockquote>)}</details>}
    </div>
  );
}

/** Discord turns **this** into bold. It shows that way until someone clicks in to write. */
function Discord(w: Writing) {
  const [writing, setWriting] = useState(false);
  const shown = discordText(w.text);
  return (
    <div className="as-discord">
      <Image src={clubLogo} alt="" width={42} height={42} />
      <div>
        <p><strong>Thinking Machines</strong>{w.view.channel && <span>#{w.view.channel.replace(/^#/, "")}</span>}</p>
        {!w.text || (writing && !w.fixed) ? <Words {...w} label="Discord post" focus={writing} onFocus={() => setWriting(true)} onBlur={() => setWriting(false)} />
          : w.fixed ? <div className="words">{shown}</div>
            : <div className="words" role="button" tabIndex={0} aria-label="Edit the post" onClick={() => setWriting(true)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setWriting(true); } }}>{shown}</div>}
      </div>
    </div>
  );
}

const Instagram = (w: Writing) => (
  <div className="as-instagram">
    <p><Image src={clubLogo} alt="" width={32} height={32} /><strong>Thinking Machines</strong></p>
    <div className="as-picture">The flyer goes here</div>
    <Words {...w} label="Caption" />
  </div>
);

/** The draft as it will look once it's out. */
export function Preview(w: Writing): ReactNode {
  const most = LONGEST[w.view.kind], left = most - w.text.length;
  return (
    <>
      {w.view.kind === "email" ? <Email {...w} /> : w.view.kind === "discord" ? <Discord {...w} /> : <Instagram {...w} />}
      {!w.fixed && left < most * 0.15 && <p className="muted small">{left} characters left</p>}
    </>
  );
}
