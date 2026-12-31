import { revalidatePath } from "next/cache";
import { z } from "zod";
import { clubToday } from "@/components/dates";
import { answer } from "@/lib/answer";
import { Day, Details, meetingView } from "@/lib/meetings/api";
import { addTask, addUsualTasks, putBack, saveBody, saveDetails } from "@/lib/meetings/store";
import { deleteRecording } from "@/lib/meetings/recordings";
import { addTopic, removeTopic, tickTopic } from "@/lib/meetings/topics";
import type { PageSaved } from "@/lib/meetings/view";

// One meeting, by its event's ref or id. See lib/meetings/view.ts for what comes back.

type Params = { params: Promise<{ ref: string }> };
const by = (officer: { id: string }) => ({ kind: "officer" as const, id: officer.id });
const refresh = () => { for (const page of ["/", "/calendar"]) revalidatePath(page); };

export const GET = (request: Request, { params }: Params) => answer(request, async () => meetingView((await params).ref));

/** Autosave: { body, version } → { version }. */
export const PUT = (request: Request, { params }: Params) => answer(request, async (officer): Promise<PageSaved> => {
  const { body, version } = z.object({ body: z.string(), version: z.string().max(20) }).parse(await request.json());
  return { version: await saveBody(by(officer), (await params).ref, version, body) };
});

/** Its topic, lead, name, day, time or place. */
export const PATCH = (request: Request, { params }: Params) => answer(request, async (officer) => {
  const { ref } = await params;
  await saveDetails(by(officer), ref, Details.parse(await request.json()));
  refresh();
  return meetingView(ref);
});

const Doing = z.discriminatedUnion("do", [
  z.object({ do: z.literal("add-task"), title: z.string(), assignee: z.string().nullish(), date: Day.nullish() }),
  z.object({ do: z.literal("add-usual-tasks") }),
  z.object({ do: z.literal("add-topic"), text: z.string() }),
  z.object({ do: z.literal("tick-topic"), topic: z.uuid(), done: z.boolean() }),
  z.object({ do: z.literal("remove-topic"), topic: z.uuid() }),
  z.object({ do: z.literal("delete-recording"), recording: z.uuid() }),
  z.object({ do: z.literal("put-back"), edit: z.uuid() }),
]);
export const POST = (request: Request, { params }: Params) => answer(request, async (officer) => {
  const { ref } = await params, what = Doing.parse(await request.json());
  if (what.do === "add-task") await addTask(by(officer), ref, what);
  else if (what.do === "add-usual-tasks") await addUsualTasks(by(officer), ref, clubToday());
  else if (what.do === "add-topic") await addTopic(by(officer), what.text, { ref });
  else if (what.do === "tick-topic") await tickTopic(ref, what.topic, what.done);
  else if (what.do === "remove-topic") await removeTopic(by(officer), ref, what.topic);
  else if (what.do === "delete-recording") await deleteRecording(ref, what.recording);
  else await putBack(by(officer), ref, what.edit);
  refresh();
  return meetingView(ref);
});
