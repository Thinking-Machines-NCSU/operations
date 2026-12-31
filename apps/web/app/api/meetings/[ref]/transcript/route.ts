import { answer } from "@/lib/answer";
import { recordingsOf, transcriptOf } from "@/lib/meetings/recordings";
import { findMeeting, MeetingError } from "@/lib/meetings/store";
import type { Transcript } from "@/lib/meetings/view";

/** Everything said in this meeting's recordings. Fetched on its own, because it can be long. */
export const GET = (request: Request, { params }: { params: Promise<{ ref: string }> }) => answer(request, async (): Promise<Transcript> => {
  const row = await findMeeting((await params).ref);
  if (!row) throw new MeetingError("This meeting doesn't have a page, or was deleted.", "gone");
  const recordings = await recordingsOf(row.meeting.id), lines = await transcriptOf(recordings.map((r) => r.id));
  return { recordings: recordings.map((r) => ({ ...r, lines: lines[r.id]! })) };
});
