import type { ClubRole } from "@operations/core";
import type { ActivityEntry } from "@/lib/activity";
import { activityTime } from "./dates";

export type TimelineLine = { id: string; text: string; detail: string | null; /** Opens this item's sidebar. */ itemId: string | null; /** Or goes to this page. */ href: string | null };
/** Google Calendar doesn't say which person made an edit, so it has a face of its own. */
export type Face = { kind: "officer"; name: string; picture: string | null } | /** The club's own agent. */ { kind: "club" } | /** An officer's, like Claude. */ { kind: "agent"; name: string } | { kind: "google" };
export type TimelineRow = {
  /** The oldest entry in it, so a row keeps its identity while newer entries join. */
  id: string;
  /** When its newest entry happened, as an ISO time. */
  at: string;
  time: string;
  who: string;
  /** Whoever did it: two when an officer's own agent did it with them. */
  faces: Face[];
  role: ClubRole | null;
  byMe: boolean;
  /** One line, or a summary with its lines folded under it. */
  summary: string | null;
  lines: TimelineLine[];
};

/** This many of the same thing in a row, close together, become one row. */
const GROUP_FROM = 3;
const GROUP_WITHIN_MS = 30 * 60_000;

const quote = (s: string) => `“${s}”`;

const isOpen = (status: NonNullable<ActivityEntry["reply"]>["status"]) => ["draft", "approved", "sending", "failed", "unknown"].includes(status);
const POSTS = { discord: "Discord post", instagram: "Instagram caption" } as const;

function replyText(action: ActivityEntry["action"], { subject, status, kind }: NonNullable<ActivityEntry["reply"]>) {
  const it = kind === "email" ? `reply to ${quote(subject)}` : `${POSTS[kind]} for ${quote(subject)}`;
  if (action === "drafted_reply") return `drafted ${kind === "instagram" ? "an" : "a"} ${it}.`;
  if (action === "discarded_reply") return `discarded the ${it}.`;
  if (action === "took_back_reply") return `took back the ${it}.`;
  if (action === "posted_draft") return `posted the ${it}.`;
  // Approving isn't sending: the script can still fail, or not have run yet.
  const ing = action === "put_in_gmail" ? "put in Gmail" : "sent";
  if (status === (action === "put_in_gmail" ? "drafted" : "sent")) return action === "put_in_gmail" ? `put the ${it} in Gmail.` : `sent the ${it}.`;
  if (status === "failed") return `tried to get the ${it} ${ing}, but it failed.`;
  if (status === "unknown") return `approved the ${it}, but we can't tell if it was ${ing}.`;
  return `approved the ${it}. It hasn't been ${ing} yet.`;
}

function itemText({ action, detail, actor }: ActivityEntry, item: NonNullable<ActivityEntry["item"]>) {
  const title = quote(item.title);
  const where = actor.kind === "google" ? " in Google Calendar" : "";
  switch (action) {
    case "created": return item.kind === "memory" ? `noted ${title}.` : `added the ${item.kind} ${title}${where}.`;
    case "done": return `marked ${title} done.`;
    case "reopened": return `put ${title} back on the list.`;
    case "deleted": return `deleted ${title}${where}.`;
    case "restored": return `brought back ${title}${where}.`;
    case "published": return detail?.startsWith("on ") ? `put ${title} ${detail}.` : `took ${title} off Google Calendar.`;
    default: return `changed ${title}${where}.`;
  }
}

const hrefOf = ({ item }: ActivityEntry) => (item && !item.gone && item.kind === "memory" ? "/memory" : null);

const VERBS: Partial<Record<ActivityEntry["action"], string>> = {
  created: "added", changed: "changed", done: "finished", reopened: "reopened", deleted: "deleted", restored: "brought back", published: "updated the calendars for", drafted_reply: "drafted",
};

/** "added 4 tasks, 2 events and 1 note" */
function summarize(entries: ActivityEntry[]) {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const kind = e.reply ? "draft" : e.item?.kind === "memory" ? "note" : (e.item?.kind ?? "item");
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, n]) => `${n} ${n === 1 ? kind : `${kind}s`}`);
  return `${VERBS[entries[0]!.action] ?? "handled"} ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]}.`;
}

function facesOf(actor: ActivityEntry["actor"]): Face[] {
  if (actor.kind === "google") return [{ kind: "google" }];
  if (actor.kind === "agent") return [{ kind: "club" }];
  return [{ kind: "officer", name: actor.name, picture: actor.avatarUrl }, ...(actor.via ? [actor.via === "Agent" ? { kind: "club" as const } : { kind: "agent" as const, name: actor.via }] : [])];
}

const actorKey = (e: ActivityEntry) => (e.actor.kind === "officer" ? `officer:${e.actor.id ?? e.actor.name}:${e.actor.via ?? ""}` : e.actor.kind);

/** Entries, newest first, as rows to read. A replay can write hundreds at once, so runs of the same thing are folded. */
export function timelineRows(entries: ActivityEntry[], officerId: string): TimelineRow[] {
  const runs: ActivityEntry[][] = [];
  for (const e of entries) {
    const last = runs.at(-1);
    const prev = last?.at(-1);
    if (last && prev && actorKey(prev) === actorKey(e) && prev.action === e.action && prev.at.getTime() - e.at.getTime() < GROUP_WITHIN_MS) last.push(e);
    else runs.push([e]);
  }
  return runs.flatMap((run) => (run.length >= GROUP_FROM ? [run] : run.map((e) => [e]))).map((group) => {
    const newest = group[0]!;
    const roles = new Set(group.map((e) => e.item?.role ?? null));
    return {
      id: group.at(-1)!.id,
      at: newest.at.toISOString(),
      time: activityTime(newest.at),
      who: newest.actor.kind === "agent" ? "Agent" : newest.actor.kind === "google" ? "Someone" : newest.actor.via ? `${newest.actor.name.split(" ")[0]} + ${newest.actor.via}` : newest.actor.name,
      faces: facesOf(newest.actor),
      role: roles.size === 1 ? [...roles][0]! : null,
      byMe: newest.actor.kind === "officer" && newest.actor.id === officerId,
      summary: group.length > 1 ? summarize(group) : null,
      lines: group.map((e) => ({
        id: e.id,
        text: e.item ? itemText(e, e.item) : e.reply ? replyText(e.action, e.reply) : "did something that's gone now.",
        detail: e.action === "published" ? null : e.detail,
        itemId: e.item ? (!e.item.gone && e.item.kind !== "memory" ? e.item.id : null) : e.reply && isOpen(e.reply.status) ? e.reply.itemId : null,
        href: hrefOf(e),
      })),
    };
  });
}
