import { MEETING_KINDS } from "@operations/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { clubToday } from "@/components/dates";
import { answer } from "@/lib/answer";
import { Details, meetingView, Day } from "@/lib/meetings/api";
import { addMeeting } from "@/lib/meetings/store";

const New = Details.extend({ date: Day, /** The event it's for, by ref or id. Without one, a new event is added, in the app only. */ event: z.string().max(40).optional(), kind: z.enum(MEETING_KINDS).default("members"), usualTasks: z.boolean().default(false) });

/** Starts a meeting's page. */
export const POST = (request: Request) => answer(request, async (officer) => {
  const { event, usualTasks, ...details } = New.parse(await request.json());
  const ref = await addMeeting({ kind: "officer", id: officer.id }, { ...details, eventRef: event, calendar: null, withTasks: usualTasks, today: clubToday() });
  for (const page of ["/", "/calendar"]) revalidatePath(page);
  return meetingView(ref);
});
