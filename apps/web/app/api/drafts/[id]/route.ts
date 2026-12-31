import type { Officer } from "@operations/core";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { answer } from "@/lib/answer";
import { approveDraft, discardDraft, draftView, markPosted, saveDraft, settleDraft, startDraft, takeBack } from "@/lib/drafts/store";

// One task's draft, by the task's id. See lib/drafts/view.ts for what comes back.

type Params = { params: Promise<{ id: string }> };
const by = (o: Officer) => ({ kind: "officer" as const, id: o.id, name: o.name });

export const GET = (request: Request, { params }: Params) => answer(request, async () => draftView((await params).id));

const Version = z.string().max(20);
/** Autosave. */
export const PUT = (request: Request, { params }: Params) => answer(request, async (officer) => {
  const { id } = await params;
  await saveDraft(by(officer), id, z.object({ text: z.string(), version: Version, everyone: z.boolean().optional() }).parse(await request.json()));
  return draftView(id);
});

const Doing = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), kind: z.enum(["discord", "instagram"]), channel: z.string().optional() }),
  z.object({ do: z.enum(["send", "gmail"]), version: Version }),
  z.object({ do: z.enum(["take-back", "discard", "posted", "there", "not-there"]) }),
]);
export const POST = (request: Request, { params }: Params) => answer(request, async (officer) => {
  const { id } = await params, who = by(officer), what = Doing.parse(await request.json());
  switch (what.do) {
    case "start": await startDraft(who, id, { kind: what.kind, channel: what.channel }); break;
    case "send": case "gmail": await approveDraft(who, id, { mode: what.do === "send" ? "send" : "draft", version: what.version }); break;
    case "take-back": await takeBack(who, id); break;
    case "discard": await discardDraft(who, id); break;
    case "posted": await markPosted(who, id); break;
    default: await settleDraft(who, id, what.do === "there");
  }
  for (const page of ["/", "/calendar", "/meetings"]) revalidatePath(page);
  return what.do === "discard" ? null : draftView(id);
});
