import type { ClubItem } from "@operations/core";

// What the chat in the corner and the server say to each other. The server keeps no copy of a conversation: the browser
// sends the earlier turns along each time.

/** What an officer can put back after the agent changed it. */
export type Undoable = Partial<Pick<ClubItem, "title" | "notes" | "role" | "assignee" | "date" | "startTime" | "endTime" | "location" | "done" | "standing">>;

/** One task, event or memory the agent touched. */
export type ChatChange = {
  id: string;
  kind: ClubItem["kind"];
  title: string;
  role: ClubItem["role"];
  /** In a few words: "due 1/14 → 1/20". */
  detail: string | null;
  did: "added" | "changed" | "deleted";
  /** For a change: how it was, and when it changed, so undoing never overwrites something newer. */
  before: Undoable | null;
  at: string;
  /** For the agent, in later turns. */
  note: string;
};
export type ChatSource = { label: string; /** A page in the app. */ href?: string; /** Somewhere else, like the doc. */ url?: string };

/** Sent as they happen, one JSON object per line. */
export type ChatEvent =
  | { type: "step"; text: string }
  | { type: "file"; text: string }
  | { type: "change"; change: ChatChange }
  | { type: "answer"; text: string; sources: ChatSource[] }
  | { type: "error"; text: string };

export type ChatTurn = { you: string; file?: { name: string; text: string }; answer: string; did: string[] };
export const MAX_MESSAGE = 5000;
/** Earlier turns the agent still sees. */
export const MAX_TURNS = 8;
