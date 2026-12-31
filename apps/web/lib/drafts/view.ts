import type { DraftKind } from "@operations/core";
import type { ProblemCode } from "../answer";

// What the browser and /api/drafts say to each other. Types only.

export type { DraftKind };
/** "sent" also covers a post an officer says is up. "drafted" was put in Gmail as a draft. */
export type DraftStatus = "draft" | "approved" | "sending" | "sent" | "drafted" | "failed" | "unknown";

/** GET /api/drafts/<task id>: the task's open draft, or else the last one that went out. */
export type DraftView = {
  id: string;
  itemId: string;
  kind: DraftKind;
  text: string;
  /** Changes with the text and with who it goes to. */
  version: string;
  status: DraftStatus;
  mode: "send" | "draft" | null;
  error: string | null;
  /** We can't tell if it went out. An officer has to look. */
  lost: boolean;
  /** Whether the app can send this kind itself. */
  canSend: boolean;
  /** Null while it's as the club's agent wrote it. */
  changed: { who: string; via: string | null; at: string } | null;
  /** Discord, like "announcements". */
  channel: string | null;
  email: null | {
    from: string; to: string[]; cc: string[];
    /** Everyone else on the email. They're in cc if the officer chose to copy them. */
    others: string[];
    subject: string;
    /** The club already wrote back since that email. */
    answered: boolean;
    /** The sender's real address, when replies go to another one. */
    replyToDiffers: string | null;
    thread: { author: string; at: string; text: string; url: string | null; answering: boolean }[];
  };
};
/** `now` comes with "changed". */
export type DraftFailure = { error: string; code: ProblemCode | "signed_out" | "failed"; now?: DraftView };
export type DraftSummary = { kind: DraftKind; status: DraftStatus };
