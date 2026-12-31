import type { MeetingDetails, MeetingKind } from "@operations/core";
import type { Item } from "@/components/items";
import type { AgendaItem } from "../drive/agenda";
import type { MeetingProblem } from "./store";

// What the browser and /api/meetings say to each other. Types only.

export type Topic = {
  id: string; text: string; by: string; via: string | null; done: boolean;
  /** The officer meeting it was carried over from, YYYY-MM-DD. */
  from: string | null;
};

export type RecordingSummary = { id: string; startedAt: string; endedAt: string | null; /** The bot is still in the call, and lines are still coming in. */ live: boolean };
/** at: ms since the recording began. */
export type TranscriptLine = { n: number; at: number; speaker: string; text: string };
/** GET /api/meetings/<ref>/transcript. Lines are in the order people began to talk. */
export type Transcript = { recordings: (RecordingSummary & { lines: TranscriptLine[] })[] };

/** GET /api/meetings/<ref or event id>. Every change but a page save answers with this too. */
export type MeetingView = MeetingDetails & {
  ref: string;
  kind: MeetingKind;
  /** What officers want to talk about, oldest first. Empty for members' meetings. */
  topics: Topic[];
  /** Its name, day, time and place. */
  event: Item;
  /** Markdown. Raw HTML in it is text. */
  body: string;
  version: string;
  /** Read out of the page. */
  agenda: AgendaItem[];
  docUrl: string | null;
  tasks: (Item & { ref: string })[];
  notReady: string[];
  /** Almost always none or one. Several if the bot had to join again. */
  recordings: RecordingSummary[];
  history: { id: string; at: string; who: string; via: string | null; part: "details" | "body" }[];
};
/** PUT { body, version } saves the page. */
export type PageSaved = { version: string };
/** `now` comes with "changed": the page as someone else left it. */
export type MeetingFailure = { error: string; code: MeetingProblem | "signed_out" | "failed"; now?: { body: string; version: string } };
