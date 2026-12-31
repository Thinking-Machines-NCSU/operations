import { notFound, redirect } from "next/navigation";
import { requireOfficer } from "@/lib/auth";
import { findMeeting } from "@/lib/meetings/store";

/** The address officers' agents give for a meeting. Its page opens beside the list. */
export default async function MeetingAddress({ params }: { params: Promise<{ ref: string }> }) {
  await requireOfficer();
  const row = await findMeeting((await params).ref);
  if (!row) notFound();
  redirect(`/meetings?meeting=${row.event.id}`);
}
