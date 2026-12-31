import "server-only";
import { clubItems, type ClubItem, type DraftKind } from "@operations/core";
import { and, eq, isNull, sql } from "drizzle-orm";
import { saveNew, type Tx } from "../activity";
import { Problem } from "../answer";
import { getDb } from "../db";
import { emailById, recipients, replyTaskTitle, replyValues } from "../drafts/email";
import { approveDraft, checkText, describeDraft, draftName, draftView, saveDraft, startDraft, takeBack, type By } from "../drafts/store";
import type { DraftSummary, DraftView } from "../drafts/view";
import { nextRef } from "../meetings/store";
import { removeSecrets } from "../private";
import type { AgentSession } from "./auth";
import { itemByRef, ToolError } from "./read";
import { actor, noSecrets, saveWords, type Basis } from "./write";

// Drafts for officers' agents. Sending needs the version the officer was shown, and never takes an address.

const by = (s: AgentSession): By => ({ ...actor(s), name: s.officer.name });
export const draftNote = (d: DraftSummary | undefined) => (d ? ` [has a draft: ${describeDraft(d)}]` : "");

const quote = (text: string) => text.split("\n").map((l) => `  | ${l}`).join("\n");
function show(ref: string, d: DraftView) {
  const e = d.email;
  return [
    `Draft on ${ref}: ${describeDraft(d)}. Version ${d.version}${d.changed ? `, last changed by ${d.changed.who}${d.changed.via ? ` + ${d.changed.via}` : ""}` : ", as the club's agent wrote it"}`,
    e && `From: ${e.from}\nTo: ${e.to.join(", ")}${e.cc.length ? `\nCc: ${e.cc.join(", ")}` : ""}\nSubject: ${e.subject}`,
    d.channel && `For #${d.channel}`,
    quote(d.text) || "  (empty)",
    d.error && `What went wrong: ${d.error}`,
    d.lost && "We can't tell if it was sent. An officer has to look in Gmail and say so in the app.",
    e && (d.status === "draft" || d.status === "failed") && [
      e.answered && "Careful: the club already wrote in this thread since that email. Read it before sending another.",
      e.replyToDiffers && `Careful: this goes to an address the sender asked for. The email came from ${e.replyToDiffers}.`,
    ].filter(Boolean).join("\n"),
  ].filter(Boolean).join("\n");
}

/** The task's draft in full, or null if it has none. */
export async function draftText(item: Pick<ClubItem, "id" | "ref">) {
  try {
    return show(item.ref, await draftView(item.id));
  } catch (e) {
    if (e instanceof Problem && e.code === "gone") return null;
    throw e;
  }
}

async function task(ref: string) {
  const item = await itemByRef(ref);
  if (item.kind !== "task") throw new ToolError(`${ref} is a ${item.kind}, not a task.`);
  return item;
}
/** What the officer said joins the task's sources, as with any other change an agent makes. */
async function keepWords(tx: Tx, s: AgentSession, id: string, said: string) {
  const source = await saveWords(tx, s, said);
  await tx.update(clubItems).set({ sourceIds: sql`array_append(array_remove(${clubItems.sourceIds}, ${source}::uuid), ${source}::uuid)` }).where(eq(clubItems.id, id));
}
const keep = (s: AgentSession, id: string, said: string) => getDb().transaction((tx) => keepWords(tx, s, id, said));

export async function writeDraft(s: AgentSession, d: { kind: DraftKind; text: string; ref?: string; answers?: string; channel?: string }, { said }: Basis) {
  noSecrets(said);
  const text = checkText(d.text);
  if (d.kind !== "email") {
    if (d.answers) throw new ToolError("Only an email reply answers an email.");
    if (!d.ref) throw new ToolError(`Which task is the ${draftName(d.kind)} for? Find or create it first.`);
    const item = await task(d.ref);
    await getDb().transaction(async (tx) => {
      await startDraft(by(s), item.id, { kind: d.kind, text, channel: d.channel }, tx);
      await keepWords(tx, s, item.id, said);
    });
    return `Wrote a draft on ${item.ref}.\n\n${await draftText(item)}`;
  }
  const email = d.answers && /^msg_[0-9a-f-]{36}$/.test(d.answers) ? await emailById(d.answers.slice(4)) : null;
  if (!email) throw new ToolError("An email reply needs answers: the id of the email it answers (msg_...). New emails can't be started here.");
  if (email.email.fromClub) throw new ToolError("The club sent that one. Pick the latest email from the other person.");
  const goesTo = await recipients(email.email);
  if (!goesTo) throw new ToolError("Nobody reads replies at that address.");
  const given = d.ref ? await task(d.ref) : null;
  const item = await getDb().transaction(async (tx) => {
    const on = given ?? (await saveNew(tx, actor(s), { kind: "task", ref: (await nextRef(tx, "task")).ref(), title: replyTaskTitle(email), sourceIds: [email.capture.id] }));
    await startDraft(by(s), on.id, replyValues(email, goesTo, text), tx);
    await keepWords(tx, s, on.id, said);
    return on;
  });
  return `${given ? `Wrote a draft on ${item.ref}.` : `Added ${item.ref} “${item.title}” with the draft.`} Show the officer the text and who it goes to.\n\n${await draftText(item)}`;
}

/** If it changed since, the agent gets it as it is now, to show the officer. */
async function withNow(item: ClubItem, work: () => Promise<void>) {
  try {
    await work();
  } catch (e) {
    if (e instanceof Problem && e.code === "changed") throw new ToolError(`${e.message} Nothing was done.\n\n${await draftText(item)}`);
    throw e;
  }
}

export async function changeDraft(s: AgentSession, d: { ref: string; version: string; text: string }, { said }: Basis) {
  noSecrets(said);
  const item = await task(d.ref);
  await withNow(item, () => saveDraft(by(s), item.id, d));
  await keep(s, item.id, said);
  return `Saved.\n\n${await draftText(item)}`;
}

export async function sendDraft(s: AgentSession, d: { ref: string; version: string }, { said }: Basis) {
  noSecrets(said);
  const item = await task(d.ref), draft = await draftView(item.id);
  if (draft.kind === "email" && draft.version === d.version && /\[[^\]\n]+\]/.test(draft.text)) throw new ToolError("Not sent: it still has parts in [brackets] to fill in.");
  if (removeSecrets(draft.text) !== draft.text) throw new ToolError("Not sent: it looks like it has a password, code or key in it. The officer can check it in the app.");
  await withNow(item, () => approveDraft(by(s), item.id, { mode: "send", version: d.version }));
  await keep(s, item.id, said);
  return `Approved. Gmail sends it within a few minutes, and the task is finished then. take_back_draft stops it if that's quick enough.\n\n${await draftText(item)}`;
}

export async function takeBackDraft(s: AgentSession, ref: string, { said }: Basis) {
  noSecrets(said);
  const item = await task(ref);
  await withNow(item, () => takeBack(by(s), item.id));
  await keep(s, item.id, said);
  return `Taken back. It won't be sent.\n\n${await draftText(item)}`;
}
