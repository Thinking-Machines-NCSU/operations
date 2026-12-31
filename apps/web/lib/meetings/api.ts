import "server-only";
import type { Officer } from "@operations/core";
import { z } from "zod";
import { clubToday } from "@/components/dates";
import { getOfficer } from "../auth";
import { forBrowser } from "../item-details";
import { agendaOf, notReady, versionOf } from "./plan";
import { findMeeting, MeetingError, meetingHistory, meetingTasks, type MeetingProblem } from "./store";
import type { MeetingFailure, MeetingView } from "./view";

const headers = { "cache-control": "private, no-store" };
const STATUS: Record<MeetingProblem, number> = { secret: 422, changed: 409, gone: 404, invalid: 400 };
const fail = (status: number, failure: MeetingFailure) => Response.json(failure, { status, headers });

/** Runs one request to /api/meetings for a signed-in officer, and puts what went wrong in words. */
export async function answer(request: Request, work: (officer: Officer) => Promise<object>) {
  // Only our own pages can use an officer's sign-in for this.
  const from = request.headers.get("sec-fetch-site");
  if (from && from !== "same-origin" && from !== "none") return fail(403, { error: "Not allowed.", code: "failed" });
  const officer = await getOfficer();
  if (!officer) return fail(401, { error: "You're signed out. Sign in again in another tab, then try again.", code: "signed_out" });
  try {
    return Response.json(await work(officer), { headers });
  } catch (e) {
    if (e instanceof MeetingError) return fail(STATUS[e.code], { error: e.message, code: e.code, now: e.now });
    if (e instanceof z.ZodError || e instanceof SyntaxError) return fail(400, { error: "Something in that isn't filled in right.", code: "invalid" });
    // Database errors can hold club data, so only the server's log gets them.
    console.error("meeting request failed", e);
    return fail(500, { error: "That didn't save. Try again.", code: "failed" });
  }
}

export async function meetingView(ref: string): Promise<MeetingView> {
  const row = await findMeeting(ref);
  if (!row) throw new MeetingError("This meeting doesn't have a page, or was deleted.", "gone");
  const { event, meeting } = row, [tasksOf, history] = await Promise.all([meetingTasks([meeting.id]), meetingHistory(meeting.id)]);
  const tasks = tasksOf(meeting.id);
  return {
    ref: event.ref, event: forBrowser(event), topic: meeting.topic, lead: meeting.lead, body: meeting.body, version: versionOf(meeting.body), agenda: agendaOf(meeting.body), docUrl: meeting.docUrl,
    tasks: tasks.map((t) => ({ ...forBrowser(t), ref: t.ref })), notReady: notReady(event, meeting, tasks, clubToday()),
    history: history.map((h) => ({ id: h.id, at: h.at.toISOString(), who: h.who ?? "A former officer", via: h.via, part: h.part })),
  };
}

export const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => { const t = new Date(`${d}T00:00:00Z`); return !Number.isNaN(t.getTime()) && t.toISOString().startsWith(d); });
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Null clears one. What's left out stays. */
export const Details = z.object({
  topic: z.string().nullish(), lead: z.string().nullish(), title: z.string().trim().min(1).max(300).optional(), date: Day.optional(), startTime: Time.nullish(), endTime: Time.nullish(), location: z.string().nullish(),
}).strict();
