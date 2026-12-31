import "server-only";
import { clubItems, meetings, officers, recordingLines, recordings, type MeetingKind, type Recording } from "@operations/core";
import { and, asc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import { AGENT, saveNew, type Tx } from "../activity";
import { Problem } from "../answer";
import { getDb } from "../db";
import { removeSecrets } from "../private";
import { OFFICER_STARTER } from "./plan";
import { hold, nextRef } from "./store";
import { transcribe } from "./transcribe";
import type { RecordingSummary, TranscriptLine } from "./view";

// What the bot in integrations/meeting-bot heard. It sends one person's words at a time, as they finish saying them.

const HOUR = 3_600_000;
/** Longer than the bot ever stays. After this, one that never said it ended counts as ended. */
const LONGEST = 3 * HOUR;
/** Together these keep the cost under a dollar a day, whatever the bot does. */
const PER_DAY = 10, MAX_SPOKEN_SECONDS = 6 * 3600;
/** Words the club uses that speech-to-text wouldn't expect. Officers' names are added to these. */
const CLUB_WORDS = ["Thinking Machines", "NC State", "Hunt Library", "Talley", "Panopto", "Linktree", "Luma", "Discord", "Claude", "DeepSeek", "OpenRouter", "Supabase", "GitHub", "LLM", "agent harness", "Student Government", "Get Involved"];

export async function startRecording(channel: string) {
  const [today] = await getDb().select({ n: sql<number>`count(*)::int` }).from(recordings).where(gt(recordings.startedAt, new Date(Date.now() - 24 * HOUR)));
  if (today!.n >= PER_DAY) throw new Problem(`There were already ${PER_DAY} recordings in the last day.`);
  const [row] = await getDb().insert(recordings).values({ channel }).returning({ id: recordings.id });
  return row!.id;
}

const isLive = (r: Recording) => r.endedAt === null && Date.now() - r.startedAt.getTime() < LONGEST;
async function running(id: string) {
  const [row] = await getDb().select().from(recordings).where(eq(recordings.id, id));
  if (!row || !isLive(row)) throw new Problem("That recording has ended, or was deleted.", "gone");
  return row;
}
export async function endRecording(id: string) {
  await getDb().update(recordings).set({ endedAt: new Date() }).where(and(eq(recordings.id, id), isNull(recordings.endedAt)));
}

export type Spoken = { id: string; n: number; at: number; who: string; name: string; wav: Buffer };

/** Writes out one person's turn and saves the words. The audio is gone when this returns. */
export async function saveSpoken({ id, n, at, who, name, wav }: Spoken) {
  await running(id);
  const db = getDb(), mine = eq(recordingLines.recordingId, id);
  const [[there], [so], team] = await Promise.all([
    db.select({ n: recordingLines.n }).from(recordingLines).where(and(mine, eq(recordingLines.n, n))),
    db.select({ seconds: sql<number>`coalesce(sum(${recordingLines.seconds}), 0)::float8` }).from(recordingLines).innerJoin(recordings, eq(recordings.id, recordingLines.recordingId)).where(gt(recordings.startedAt, new Date(Date.now() - 24 * HOUR))),
    db.select({ name: officers.name }).from(officers).where(eq(officers.active, true)),
  ]);
  if (there) return;
  if (so!.seconds > MAX_SPOKEN_SECONDS) throw new Problem("That's more speech than one day can have.");
  const { text, cost } = await transcribe(wav, [...new Set([...team.map((o) => o.name), name, ...CLUB_WORDS])]), words = removeSecrets(text);
  await db.transaction(async (tx) => {
    // Held, so two people's first words can't make two meetings.
    const [row] = await tx.select().from(recordings).where(eq(recordings.id, id)).for("update");
    if (!row) throw new Problem("That recording was deleted.", "gone");
    if (!row.meetingId && words) await tx.update(recordings).set({ meetingId: await meetingFor(tx, row) }).where(eq(recordings.id, id));
    const [officer] = await tx.select({ name: officers.name }).from(officers).where(eq(officers.discordUserId, who));
    await tx.insert(recordingLines).values({ recordingId: id, n, at, seconds: (wav.length - 44) / 32_000, discordUserId: who, speaker: officer?.name ?? name, text: words, cost }).onConflictDoNothing();
  });
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** Someone may start early or late, but a meeting this far off is another one. */
const NEAR_MINUTES = 120;

/** The planned meeting it was, by the time it started. If nothing was planned, it gets a page of its own. */
async function meetingFor(tx: Tx, { channel, startedAt }: Recording) {
  const [date, time] = startedAt.toLocaleString("sv-SE", { timeZone: "America/New_York" }).slice(0, 16).split(" ") as [string, string];
  const kind: MeetingKind = channel.toLowerCase() === "officers" ? "officers" : "members";
  const { ref } = await nextRef(tx, "event");
  const planned = await tx.select({ id: meetings.id, start: clubItems.startTime }).from(meetings).innerJoin(clubItems, eq(clubItems.id, meetings.itemId))
    .where(and(eq(meetings.kind, kind), eq(clubItems.date, date), isNull(clubItems.runId), isNull(clubItems.deletedAt)));
  const away = (m: { start: string | null }) => (m.start ? Math.abs(minutes(m.start) - minutes(time)) : NEAR_MINUTES);
  const [nearest] = planned.filter((m) => away(m) <= NEAR_MINUTES).sort((a, b) => away(a) - away(b));
  if (nearest) return nearest.id;
  const event = await saveNew(tx, AGENT, { kind: "event", ref: ref(), title: kind === "officers" ? "Officer meeting" : `Online meeting in ${channel}`, date, startTime: time, location: "Discord" });
  const [meeting] = await tx.insert(meetings).values({ itemId: event.id, kind, body: kind === "officers" ? OFFICER_STARTER : "" }).returning({ id: meetings.id });
  return meeting!.id;
}

/** The meeting's recordings, oldest first, without what was said. */
export async function recordingsOf(meetingId: string): Promise<RecordingSummary[]> {
  const found = await getDb().select().from(recordings).where(eq(recordings.meetingId, meetingId)).orderBy(asc(recordings.startedAt));
  return found.map((r) => ({ id: r.id, startedAt: r.startedAt.toISOString(), endedAt: r.endedAt?.toISOString() ?? null, live: isLive(r) }));
}

/** Every line, in the order people began to talk. */
export async function transcriptOf(ids: string[]): Promise<Record<string, TranscriptLine[]>> {
  const found = ids.length ? await getDb().select().from(recordingLines).where(and(inArray(recordingLines.recordingId, ids), ne(recordingLines.text, ""))).orderBy(asc(recordingLines.at), asc(recordingLines.n)) : [];
  return Object.fromEntries(ids.map((id) => [id, found.filter((l) => l.recordingId === id).map((l) => ({ n: l.n, at: l.at, speaker: l.speaker, text: l.text }))]));
}

/** For good: nobody can put back what people said. A bot still in the call stops at its next line. */
export const deleteRecording = (ref: string, id: string) => getDb().transaction(async (tx) => {
  const { meeting } = await hold(tx, ref);
  await tx.delete(recordings).where(and(eq(recordings.id, id), eq(recordings.meetingId, meeting.id)));
});
