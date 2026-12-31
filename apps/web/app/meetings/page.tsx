import Link from "next/link";
import { clubToday } from "@/components/dates";
import { ItemPanel } from "@/components/item-panel";
import { ItemsProvider } from "@/components/items";
import { MeetingLists } from "@/components/meeting/lists";
import { requireOfficer } from "@/lib/auth";
import { forBrowser } from "@/lib/item-details";
import { meetingList } from "@/lib/meetings/pages";
import { viewingAs } from "@/lib/view-as";

/** Every meeting's page. Opening one happens in the browser: see ItemsProvider. */
export default async function MeetingsPage() {
  const officer = await requireOfficer();
  const today = clubToday();
  const { meetings, without } = await meetingList(today);
  return (
    <ItemsProvider items={[...meetings.map((m) => m.event), ...without].map(forBrowser)} pages={meetings.map((m) => m.event.id)}>
      <main className="meetings">
        <MeetingLists today={today} about={Object.fromEntries(meetings.map(({ event, topic, lead, needed }) => [event.id, { topic, lead, needed }]))} />
        {officer.isAdmin && !(await viewingAs(officer)) && <p className="meetings-import"><Link href="/meetings/import">Bring in meetings from the club docs</Link></p>}
      </main>
      <ItemPanel today={today} />
    </ItemsProvider>
  );
}
