import "server-only";
import { captures, emails, replyDrafts, type Capture, type Email } from "@operations/core";
import { eq } from "drizzle-orm";
import { wellFormed } from "../agent/lookup";
import { getDb } from "../db";
import { isNoReply } from "../gmail/address";
import { gmailState } from "../gmail/ingest";

// Who a reply goes to is worked out here from the email itself. Nobody's agent can choose an address.

export type Answered = { capture: Pick<Capture, "id" | "author">; email: Email };

export async function emailById(id: string): Promise<Answered | null> {
  const [row] = await getDb().select({ capture: captures, email: emails }).from(emails).innerJoin(captures, eq(captures.id, emails.captureId)).where(eq(emails.captureId, id));
  return row ?? null;
}

/** Where a reply to this email goes. Null if nobody reads replies there. */
export async function recipients(email: Email) {
  const ours = new Set((await gmailState()).account?.addresses ?? []);
  const to = [email.replyTo ?? email.fromAddress].filter((a) => a && !ours.has(a));
  if (!to.length || to.some(isNoReply)) return null;
  const others = [...new Set([...(email.replyTo ? [email.fromAddress] : []), ...email.to, ...email.cc])].filter((a) => a && !ours.has(a) && !to.includes(a));
  return { to, others };
}

const about = (subject: string) => subject.replace(/^(\s*re\s*:\s*)+/i, "").trim() || "their email";
export const replyValues = ({ capture, email }: Answered, { to, others }: { to: string[]; others: string[] }, text: string) => ({
  kind: "email", captureId: capture.id, threadId: email.threadId, to, others, text, subject: /^re:/i.test(email.subject) ? email.subject : `Re: ${email.subject}`,
} as const satisfies Partial<typeof replyDrafts.$inferInsert>);

/** "Reply to Dana Cole about Room request" */
export const replyTaskTitle = ({ capture, email }: Answered) =>
  wellFormed(`Reply to ${capture.author?.replace(/\s*<[^>]*>\s*$/, "").trim() || email.fromAddress} about ${about(email.subject)}`.slice(0, 300));
