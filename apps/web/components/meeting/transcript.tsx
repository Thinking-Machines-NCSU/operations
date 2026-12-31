"use client";
import { useCallback, useEffect, useState } from "react";
import type { RecordingSummary, Transcript as Said, TranscriptLine } from "@/lib/meetings/view";
import { clock } from "../dates";
import { Bar } from "../skeleton";
import { MeetingFailed, OFFLINE, request } from "./data";

const LIVE_MS = 10_000;
/** After this long without a word, the same person's next words start a new paragraph. */
const PAUSE_MS = 60_000;

const startedAt = (r: RecordingSummary) => clock(new Date(r.startedAt).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }));
function length(r: RecordingSummary) {
  if (!r.endedAt) return null;
  const minutes = Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 60_000), hours = Math.floor(minutes / 60);
  return minutes < 1 ? "under a minute" : [hours && `${hours} hr`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(" ");
}
/** How far in: 4:05, or 1:04:05. */
function into(ms: number) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

/** Someone who paused and went on is one paragraph, not several. */
function paragraphs(lines: TranscriptLine[]) {
  const all: (TranscriptLine & { last: number })[] = [];
  for (const line of lines) {
    const before = all.at(-1);
    if (before && before.speaker === line.speaker && line.at - before.last < PAUSE_MS) { before.text += ` ${line.text}`; before.last = line.at; }
    else all.push({ ...line, last: line.at });
  }
  return all;
}

/** What was said in a meeting that was recorded. Loads once it's opened, and keeps up while the bot is still in the call. */
export function Transcript({ id, recordings, act }: { id: string; recordings: RecordingSummary[]; act: (body: object) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<Said["recordings"] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const load = useCallback(() => request<Said>(`meetings/${id}/transcript`, "GET").then(
    (got) => { setSaid(got.recordings); setFailed(null); },
    (e: unknown) => setFailed((e instanceof MeetingFailed ? e.failure : OFFLINE).error),
  ), [id]);
  // What's loaded knows best whether it's still going, but only the meeting knows what was deleted.
  const all = recordings.map((r) => said?.find((s) => s.id === r.id) ?? r), live = all.some((r) => r.live);
  useEffect(() => {
    if (!open) return;
    void load();
    if (!live) return;
    const timer = setInterval(() => { if (document.visibilityState === "visible") void load(); }, LIVE_MS);
    return () => clearInterval(timer);
  }, [open, live, load]);

  const remove = async (r: RecordingSummary) => {
    if (!window.confirm(`Delete this transcript for good? Nobody can bring it back.${r.live ? " The bot will also stop recording." : ""}`)) return;
    setDeleting(r.id);
    await act({ do: "delete-recording", recording: r.id });
    setDeleting(null);
  };
  if (!recordings.length) return null;
  return (
    <section className="mp-said">
      <h2>Transcript</h2>
      {all.map((r, i) => {
        const lines = said?.find((s) => s.id === r.id)?.lines;
        return (
          <section key={r.id} aria-label={all.length > 1 ? `Recording ${i + 1}` : undefined}>
            <p className="mp-said-about">
              {r.live && <span className="mp-live">Recording now</span>}
              <span className="muted">{[`Started at ${startedAt(r)}`, length(r)].filter(Boolean).join(" · ")}</span>
            </p>
            {open && (
              <>
                {lines ? (lines.length ? (
                  <ol>
                    {paragraphs(lines).map((l) => <li key={l.n}><span className="muted">{into(l.at)}</span><p><strong>{l.speaker}</strong>{l.text}</p></li>)}
                  </ol>
                ) : <p className="muted">{r.live ? "Nobody has said anything yet." : "No words were picked up."}</p>)
                  : !failed && <div className="bones" aria-busy="true"><span className="sr-only" role="status">Loading</span><Bar width="92%" /><Bar width="100%" /><Bar width="60%" /></div>}
                {lines && <button type="button" className="mp-said-delete" disabled={deleting !== null} onClick={() => void remove(r)}>{deleting === r.id ? "Deleting…" : "Delete this transcript"}</button>}
              </>
            )}
          </section>
        );
      })}
      {open && failed && <p className="muted" role="alert">{failed} <button type="button" onClick={() => void load()}>Try again</button></p>}
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide transcript" : "Read transcript"}</button>
    </section>
  );
}
