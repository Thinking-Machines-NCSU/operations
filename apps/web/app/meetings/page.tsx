import Link from "next/link";
import { clubToday } from "@/components/dates";
import { ItemPanel } from "@/components/item-panel";
import { ItemsProvider } from "@/components/items";
import { Meetings } from "@/components/meeting/lists";
import { requireOfficer } from "@/lib/auth";
import { forBrowser } from "@/lib/item-details";
import { draftMarks } from "@/lib/drafts/marks";
import { meetingList } from "@/lib/meetings/pages";
import { viewingAs } from "@/lib/view-as";

/** Every meeting, with one open beside the list. Opening one happens in the browser: see ItemsProvider. */
export default async function MeetingsPage() {
  const officer = await requireOfficer();
  const today = clubToday();
  const { meetings, without } = await meetingList(today);
  const drafts = await draftMarks();
  return (
    <ItemsProvider split drafts={drafts} items={[...meetings.map((m) => m.event), ...without].map(forBrowser)} pages={meetings.map((m) => m.event.id)}>
      <Meetings today={today} about={Object.fromEntries(meetings.map(({ event, kind, topic, lead, needed }) => [event.id, { kind, topic, lead, needed }]))}>
        {officer.isAdmin && !(await viewingAs(officer)) && <p className="meetings-import"><Link href="/meetings/import">Bring in meetings from the club docs</Link></p>}
      </Meetings>
      <ItemPanel today={today} />
    </ItemsProvider>
  );
}
