import { captures, emails, replyDrafts, type Capture, type Email, type ReplyDraft } from "@operations/core";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { AutoRefresh } from "@/components/auto-refresh";
import { SubmitButton } from "@/components/submit-button";
import { requireOfficer } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { gmailState } from "@/lib/gmail/ingest";
import { LOST_AFTER_MS, MAX_REPLY } from "@/lib/gmail/replies";
import { cancel, discard, markDone, markNotDone, putInGmail, sendNow } from "./actions";

const HANDLED_SHOWN = 20;
/** The script checks every minute, or every 5 once it has used much of its daily time. */
const QUIET_TOO_LONG_MS = 15 * 60_000;

const when = (d: Date | string) =>
  new Date(d).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const DID: Record<ReplyDraft["clicks"][number]["did"], string> = {
  send: "chose Send now", draft: "chose Put in Gmail", cancel: "took it back", discard: "discarded it", mark_done: "said it's in Gmail", mark_not_done: "said it isn't in Gmail",
};
type Mail = { capture: Capture; email: Email };

function Thread({ thread, answering }: { thread: Mail[]; answering: string }) {
  return (
    <div className="thread">
      {thread.map(({ capture, email }) => (
        <details key={capture.id} open={capture.id === answering}>
          <summary className="small"><strong>{capture.author}</strong> <span className="muted">{when(email.sentAt)}</span></summary>
          <div className="msg small">{capture.text}</div>
          {capture.url && <a className="small" href={capture.url} target="_blank" rel="noreferrer">Open in Gmail</a>}
        </details>
      ))}
    </div>
  );
}

function Clicks({ reply }: { reply: ReplyDraft }) {
  return <>{reply.clicks.map((c) => <div key={c.at} className="muted small">{c.name} {DID[c.did]}, {when(c.at)}</div>)}</>;
}

function Recipients({ reply, from }: { reply: ReplyDraft; from: string }) {
  return (
    <dl className="recipients small">
      <dt>From</dt><dd>{from}</dd>
      <dt>To</dt><dd>{reply.to.join(", ")}</dd>
      {reply.cc.length > 0 && <><dt>Cc</dt><dd>{reply.cc.join(", ")}</dd></>}
      <dt>Subject</dt><dd>{reply.subject}</dd>
    </dl>
  );
}

function OpenReply({ reply, thread, from }: { reply: ReplyDraft; thread: Mail[]; from: string }) {
  const answering = thread.find((m) => m.capture.id === reply.captureId)?.email;
  const answered = thread.some((m) => m.email.fromClub && answering && m.email.sentAt > answering.sentAt);
  const id = <input type="hidden" name="id" value={reply.id} />;
  const lost = reply.status === "unknown" || (reply.status === "sending" && Date.now() - (reply.claimedAt?.getTime() ?? 0) > LOST_AFTER_MS);
  const editable = reply.status === "draft" || reply.status === "failed";
  return (
    <section className="card reply">
      <h2>{answering?.subject ?? reply.subject}</h2>
      <Thread thread={thread} answering={reply.captureId} />
      {answered && editable && <p className="error small">The club has already written in this thread since that email. Read it before you send another.</p>}
      {answering?.replyTo && editable && (
        <p className="error small">This goes to {answering.replyTo}, which the sender asked for. The email came from {answering.fromAddress}.</p>
      )}
      {reply.status === "failed" && <p className="error small" role="alert">Not sent. {reply.error}</p>}
      {editable ? (
        <form>
          {id}
          <Recipients reply={{ ...reply, cc: [] }} from={from} />
          {reply.others.length > 0 && (
            <label className="small check"><input type="checkbox" name="everyone" defaultChecked={reply.cc.length > 0} /> Also copy everyone else on the email: {reply.others.join(", ")}</label>
          )}
          <textarea name="text" defaultValue={reply.text} rows={Math.min(24, Math.max(8, reply.text.split("\n").length + 3))} maxLength={MAX_REPLY} required aria-label="Reply" />
          {/\[[^\]\n]+\]/.test(reply.text) && <p className="error small">Fill in the parts in [brackets] before you send this.</p>}
          <div className="buttons">
            <SubmitButton className="primary" pendingText="Working…" formAction={sendNow}>Send now</SubmitButton>
            <SubmitButton pendingText="Working…" formAction={putInGmail}>Put in Gmail</SubmitButton>
            <SubmitButton pendingText="Working…" formAction={discard}>Discard</SubmitButton>
          </div>
        </form>
      ) : (
        <>
          <Recipients reply={reply} from={from} />
          <div className="msg final">{reply.text}</div>
          {lost ? (
            <form>
              {id}
              <p className="error" role="alert">
                Check Gmail. We don&apos;t know if this was {reply.mode === "send" ? "sent" : "saved as a draft"}, so it won&apos;t be tried again. Look in the thread{reply.mode === "send" ? " and in Sent" : " and in Drafts"}.
              </p>
              <div className="buttons">
                <SubmitButton pendingText="Working…" formAction={markDone}>It&apos;s there</SubmitButton>
                <SubmitButton pendingText="Working…" formAction={markNotDone}>It&apos;s not there</SubmitButton>
              </div>
            </form>
          ) : (
            <form className="buttons">
              {id}
              <span className="small">{reply.mode === "send" ? "Sending" : "Putting it in Gmail"}. This can take a minute or two.</span>
              {reply.status === "approved" && <SubmitButton pendingText="Working…" formAction={cancel}>Take it back</SubmitButton>}
            </form>
          )}
        </>
      )}
      <Clicks reply={reply} />
    </section>
  );
}

/** Replies the agent wrote. Nothing reaches Gmail until an officer clicks here. */
export default async function RepliesPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireOfficer();
  const { error } = await searchParams;
  const db = getDb();
  const mine = isNull(replyDrafts.runId);
  const [open, handled, gmail] = await Promise.all([
    db.select().from(replyDrafts).where(and(mine, inArray(replyDrafts.status, ["draft", "approved", "sending", "failed", "unknown"]))).orderBy(asc(replyDrafts.createdAt)),
    db.select().from(replyDrafts).where(and(mine, inArray(replyDrafts.status, ["sent", "drafted", "discarded"]))).orderBy(desc(replyDrafts.updatedAt)).limit(HANDLED_SHOWN),
    gmailState(),
  ]);
  const threadIds = [...new Set(open.map((r) => r.threadId))];
  const mail = threadIds.length
    ? await db.select({ capture: captures, email: emails }).from(emails).innerJoin(captures, eq(captures.id, emails.captureId)).where(inArray(emails.threadId, threadIds)).orderBy(asc(emails.sentAt))
    : [];
  const quiet = !gmail.lastCheck || Date.now() - gmail.lastCheck.getTime() > QUIET_TOO_LONG_MS;

  return (
    <main>
      {open.some((r) => r.status === "approved" || r.status === "sending") && <AutoRefresh everyMs={5000} />}
      <header className="top">
        <h1>Email replies</h1>
        <Link href="/">Home</Link>
      </header>
      <p className="muted">The agent wrote these. Edit one, then send it, or put it in Gmail as a draft and finish it there.</p>
      {quiet && <p className="error small" role="alert">{gmail.lastCheck ? `The Gmail script last checked in ${when(gmail.lastCheck)}.` : "The Gmail script hasn't checked in yet."} Replies won&apos;t go out until it runs.</p>}
      {error === "handled" && <p className="error" role="alert">That click did nothing: the reply was empty, or someone handled it first. Here&apos;s how it stands now.</p>}
      {open.length === 0 && <p className="muted">Nothing to check.</p>}
      {open.map((r) => <OpenReply key={r.id} reply={r} thread={mail.filter((m) => m.email.threadId === r.threadId)} from={gmail.account?.from ?? "the club's Gmail address"} />)}
      {handled.length > 0 && (
        <details>
          <summary className="muted">Handled <span className="small">{handled.length}</span></summary>
          {handled.map((r) => (
            <details key={r.id} className="card reply">
              <summary>{r.subject} <span className="muted small">· {r.status === "sent" ? "sent" : r.status === "drafted" ? "put in Gmail" : "discarded"} · {r.to.join(", ")}</span></summary>
              {r.cc.length > 0 && <div className="muted small">Cc {r.cc.join(", ")}</div>}
              <div className="msg final">{r.text}</div>
              <Clicks reply={r} />
            </details>
          ))}
        </details>
      )}
    </main>
  );
}
