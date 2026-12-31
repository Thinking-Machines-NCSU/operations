import "server-only";
import { z } from "zod";
import { clubToday } from "@/components/dates";
import { forBrowser } from "../item-details";
import { agendaOf, notReady, versionOf } from "./plan";
import { findMeeting, MeetingError, meetingHistory, meetingTasks } from "./store";
import { recordingsOf } from "./recordings";
import { topicsFor } from "./topics";
import type { MeetingView } from "./view";

export async function meetingView(ref: string): Promise<MeetingView> {
  const row = await findMeeting(ref);
  if (!row) throw new MeetingError("This meeting doesn't have a page, or was deleted.", "gone");
  const { event, meeting } = row, [tasksOf, history, topics, recordings] = await Promise.all([meetingTasks([meeting.id]), meetingHistory(meeting.id), topicsFor(row), recordingsOf(meeting.id)]);
  const tasks = tasksOf(meeting.id);
  return {
    ref: event.ref, kind: meeting.kind, topics, recordings, event: forBrowser(event), topic: meeting.topic, lead: meeting.lead, body: meeting.body, version: versionOf(meeting.body), agenda: agendaOf(meeting.body), docUrl: meeting.docUrl,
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
