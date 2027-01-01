import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  type AnyPgColumn,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

// Every table enables RLS with no policies: Supabase's public REST API (anon/publishable key) gets nothing.
// The server connects as the postgres role, which bypasses RLS. Supabase Auth handles sign-in only.
const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

// ---------------------------------------------------------------------------------------------
// Officers
// ---------------------------------------------------------------------------------------------

export const CLUB_ROLES = ["president", "researcher", "treasurer", "content_creator", "marketing", "events"] as const;
export const clubRole = pgEnum("club_role", CLUB_ROLES);

/**
 * One row per officer. Access comes from GitHub (member of the org's officers team) or Discord (Officer role
 * in the club server), checked at every sign-in; the row is created on first sign-in. Setting active = false
 * blocks someone immediately, even if they're still on the team or have the role.
 */
export const officers = pgTable(
  "officers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** Contact email, if known. Not used for sign-in. */
    email: text("email"),
    roles: clubRole("roles").array().notNull().default(sql`'{}'::club_role[]`),
    /** GitHub numeric user id (stable across username changes). */
    githubUserId: text("github_user_id"),
    githubLogin: text("github_login"),
    /** Discord user id. Also lets triage match @mentions and message authors to an officer. */
    discordUserId: text("discord_user_id"),
    avatarUrl: text("avatar_url"),
    /** Can manage officers' roles and access in the app. */
    isAdmin: boolean("is_admin").notNull().default(false),
    /** Up to when they've looked at the timeline; null if never. */
    timelineSeenAt: timestamp("timeline_seen_at", { withTimezone: true }),
    /** Inactive officers keep their history but can't sign in or be assigned. */
    active: boolean("active").notNull().default(true),
    /** Last time GitHub team or Discord role membership was confirmed. Sessions older than this re-check. */
    accessVerifiedAt: timestamp("access_verified_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("officers_email_uq").on(sql`lower(${t.email})`),
    uniqueIndex("officers_github_uq").on(t.githubUserId),
    uniqueIndex("officers_discord_uq").on(t.discordUserId),
  ],
).enableRLS();

/**
 * Which Supabase Auth user is which officer. Written by the OAuth callback after the membership check, read on
 * every request by the session's verified user id (JWT sub). Not derived from user_metadata, which users can edit.
 * An officer can have more than one (GitHub and Discord sign-ins with different emails).
 */
export const officerAuthUsers = pgTable(
  "officer_auth_users",
  {
    authUserId: uuid("auth_user_id").primaryKey(),
    officerId: uuid("officer_id")
      .notNull()
      .references(() => officers.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("officer_auth_users_officer_idx").on(t.officerId)],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------

export const TASK_STATUSES = ["todo", "doing", "blocked", "done", "dismissed"] as const;
export const TASK_SOURCES = ["manual", "discord"] as const;
export const taskStatus = pgEnum("task_status", TASK_STATUSES);
export const taskSource = pgEnum("task_source", TASK_SOURCES);

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    notes: text("notes"),
    status: taskStatus("status").notNull().default("todo"),
    /** The role that owns it. Set even when nobody specific is assigned ("can someone book the room" → events). */
    role: clubRole("role"),
    assigneeId: uuid("assignee_id").references(() => officers.id, { onDelete: "set null" }),
    /** Defaults to the next Tuesday officer meeting when the source gives no date. */
    dueAt: timestamp("due_at", { withTimezone: true }),
    dueAllDay: boolean("due_all_day").notNull().default(false),
    source: taskSource("source").notNull().default("manual"),
    /** Stable id in the source (Discord message id); (source, source_ref) is unique. */
    sourceRef: text("source_ref"),
    /** Link back to the original message. */
    sourceUrl: text("source_url"),
    createdById: uuid("created_by_id").references(() => officers.id, { onDelete: "set null" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tasks_source_ref_uq").on(t.source, t.sourceRef),
    index("tasks_status_due_idx").on(t.status, t.dueAt),
    index("tasks_role_idx").on(t.role, t.status),
    index("tasks_assignee_idx").on(t.assigneeId, t.status),
  ],
).enableRLS();

/** Comments and history on a task, from officers or the bot. */
export const taskActivity = pgTable(
  "task_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    /** Officer who wrote it; null for the bot. */
    officerId: uuid("officer_id").references(() => officers.id, { onDelete: "set null" }),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("task_activity_task_idx").on(t.taskId, t.createdAt)],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// Triage: captures in, suggested actions out
// ---------------------------------------------------------------------------------------------

export const CAPTURE_SOURCES = ["discord_channel", "manual", "google_drive", "gmail", "calendar", "github", "linear"] as const;
export const CAPTURE_STATUSES = ["pending", "processing", "done", "failed"] as const;
export const ACTION_TYPES = ["create_task", "update_task", "add_note", "ignore"] as const;
export const ACTION_STATUSES = ["proposed", "applied", "rejected", "undone", "skipped"] as const;

export const captureSource = pgEnum("capture_source", CAPTURE_SOURCES);
export const captureStatus = pgEnum("capture_status", CAPTURE_STATUSES);
export const actionType = pgEnum("action_type", ACTION_TYPES);
export const actionStatus = pgEnum("action_status", ACTION_STATUSES);

/** Raw input waiting for triage: Discord messages saved by the poller. The nightly worker processes pending ones. */
export const captures = pgTable(
  "captures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: captureSource("source").notNull(),
    /** Stable id in the source (Discord message id); dedupes repeat polls. */
    externalRef: text("external_ref"),
    /** Display name of the author. */
    author: text("author"),
    authorDiscordId: text("author_discord_id"),
    /** Discord channel id, for grouping and links. */
    channelId: text("channel_id"),
    /** Human-readable origin: "#officers". */
    context: text("context"),
    text: text("text").notNull(),
    url: text("url"),
    status: captureStatus("status").notNull().default("pending"),
    /** For a long doc change: what changed, in a few sentences. Written the first time the agent meets it. */
    summary: text("summary"),
    error: text("error"),
    /** When the message was posted (not when it was saved). */
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** When the agent handled it for real (not in a test run). */
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("captures_source_ref_uq").on(t.source, t.externalRef),
    index("captures_status_idx").on(t.status, t.createdAt),
  ],
).enableRLS();

/**
 * One suggestion from the bot. Starts as "proposed"; an officer accepts (→ applied), edits then accepts,
 * or dismisses (→ rejected). Applied actions keep a snapshot so they can be undone.
 */
export const agentActions = pgTable(
  "agent_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    captureId: uuid("capture_id")
      .notNull()
      .references(() => captures.id, { onDelete: "cascade" }),
    type: actionType("type").notNull(),
    status: actionStatus("status").notNull().default("proposed"),
    confidence: text("confidence").notNull(),
    rationale: text("rationale").notNull(),
    /** The task this action created or changed. Null until applied, and for ignores. */
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "set null" }),
    /** What the bot suggested (validated fields). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Task columns before the change, for undo. Null when the action created the task. */
    before: jsonb("before").$type<Record<string, unknown> | null>(),
    /** Activity row added by add_note, for undo. */
    activityId: uuid("activity_id"),
    /** Officer who accepted, edited, dismissed, or undid it. */
    resolvedById: uuid("resolved_by_id").references(() => officers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("agent_actions_status_idx").on(t.status, t.createdAt),
    index("agent_actions_capture_idx").on(t.captureId),
  ],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// The agent: what it knows (items and daily briefs) and the runs that produced it. A row with a run belongs to that
// run's sandbox; a row without one is the club's own.
// ---------------------------------------------------------------------------------------------

export const TEST_RUN_STATUSES = ["running", "done", "failed"] as const;
export const testRunStatus = pgEnum("test_run_status", TEST_RUN_STATUSES);
/** Officers' is private. Members' can be seen by anyone with its link. */
export const CLUB_CALENDARS = ["officers", "members"] as const;
export type ClubCalendar = (typeof CLUB_CALENDARS)[number];

export const TEST_ITEM_KINDS = ["task", "event", "memory"] as const;
export const testItemKind = pgEnum("test_item_kind", TEST_ITEM_KINDS);

export type TestStep = {
  /** Which batch this step belongs to: when its first message was posted, e.g. "2026-11-10 3:42 PM". */
  batch: string;
  /** Assistant text and any reasoning the model returned. */
  text?: string;
  reasoning?: string;
  toolCalls?: { name: string; args: unknown; result: string }[];
  /** One model call. `cost` is the USD the provider reports charging; absent if it does not report one. */
  usage?: { input: number; output: number; cachedInput?: number; cost?: number; /** Which host ran it. */ host?: string };
  error?: string;
  /** What each kind of search found, when two runs are being compared. */
  searches?: SearchLog[];
  /** Everything each combined search found, and what reached the model. */
  ranked?: RankedSearch[];
};

/** How a run searches: by the words themselves, or by what they mean. */
export const SEARCH_MODES = ["words", "meaning"] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];
/** A run uses one of those, or both together with dates, types and order the agent can set. */
export const RUN_SEARCHES = [...SEARCH_MODES, "combined"] as const;
export type RunSearch = (typeof RUN_SEARCHES)[number];
export type FoundLine = { id: string; label: string; text: string; score: number };
/** `kind` is a search the agent asked for, or the automatic look for anything related to new messages. */
export type SearchLog = { kind: "search" | "related"; text: string } & Record<SearchMode, FoundLine[]>;

export const SEARCH_TYPES = ["docs", "messages", "email", "github", "tasks", "events", "memories"] as const;
export type SearchOptions = { from?: string; to?: string; types?: (typeof SEARCH_TYPES)[number][]; order?: "best" | "newest"; limit?: number; person?: string; place?: string };
/** `words` and `meaning` are its place in each kind of search, if that kind found it. `why` says why it was sent or left out. */
export type RankedLine = { id: string; label: string; text: string; when?: string; words?: number; meaning?: number; sent: boolean; why: string };
export type RankedSearch = { kind: "search" | "related"; query: string; options: SearchOptions; note?: string; found: RankedLine[] };

export const testRuns = pgTable("test_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  status: testRunStatus("status").notNull().default("running"),
  /** Writes to the club's own items instead of a sandbox. */
  live: boolean("live").notNull().default(false),
  model: text("model").notNull(),
  channelIds: text("channel_ids").array().notNull(),
  fromDate: text("from_date").notNull(),
  toDate: text("to_date").notNull(),
  search: text("search", { enum: RUN_SEARCHES }).notNull().default("words"),
  /** Shared by two runs of the same dates that are being compared. */
  pairId: uuid("pair_id"),
  /** Part of the week-by-week replay on /deploy. */
  deploy: boolean("deploy").notNull().default(false),
  /** The test run it goes on from. It started with a copy of everything that one ended with. */
  afterId: uuid("after_id").references((): AnyPgColumn => testRuns.id, { onDelete: "set null" }),
  /** Batches finished so far, so a paused run can go on from there. */
  batchesDone: integer("batches_done").notNull().default(0),
  /** Set while it waits to be continued: a server call can only last five minutes. */
  pausedAt: timestamp("paused_at", { withTimezone: true }),
  /** Messages processed per batch, so the page can show progress. */
  messageCount: jsonb("message_count").$type<Record<string, number>>(),
  steps: jsonb("steps").$type<TestStep[]>().notNull().default(sql`'[]'::jsonb`),
  usage: jsonb("usage").$type<{ input: number; output: number; cachedInput: number; cost?: number }>(),
  error: text("error"),
  createdById: uuid("created_by_id").references(() => officers.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}).enableRLS();

/** What a piece of text means, as numbers, for search. Found by a hash of the text, so edited text gets a new one. */
export const embeddings = pgTable("embeddings", {
  hash: text("hash").primaryKey(),
  embedding: vector("embedding", { dimensions: 1536 }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** Tasks, events, and remembered facts, each tied to its sources. */
export const clubItems = pgTable(
  "club_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The test run it belongs to; null for the club's own. */
    runId: uuid("run_id").references(() => testRuns.id, { onDelete: "cascade" }),
    kind: testItemKind("kind").notNull(),
    /** Short id the agent uses to refer to it (t1, e2, f3). */
    ref: text("ref").notNull(),
    title: text("title").notNull(),
    notes: text("notes"),
    /** A memory that says how the club does things from now on. The agents always see these; its notes hold what was tried before and why it changed. */
    standing: boolean("standing").notNull().default(false),
    role: clubRole("role"),
    assignee: text("assignee"),
    /** Task due date or event date, YYYY-MM-DD. */
    date: text("date"),
    startTime: text("start_time"),
    endTime: text("end_time"),
    location: text("location"),
    /** Which Google calendar an event is published to; null for only in the app. */
    calendar: text("calendar").$type<ClubCalendar>(),
    /** The meeting a task is for. */
    meetingId: uuid("meeting_id").references((): AnyPgColumn => meetings.id, { onDelete: "set null" }),
    done: boolean("done").notNull().default(false),
    doneAt: timestamp("done_at", { withTimezone: true }),
    /** Officer who marked it done; null if the agent did. */
    doneById: uuid("done_by_id").references(() => officers.id, { onDelete: "set null" }),
    /** Unused: the agent no longer writes a reason. Older items may still have one. */
    why: text("why"),
    /** Capture ids of the messages this item came from (every create/update appends). */
    sourceIds: uuid("source_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** Day batch that created it. */
    createdInBatch: text("created_in_batch"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /** Officer who deleted it; null if the agent did. The agent is told not to add these again. */
    deletedById: uuid("deleted_by_id").references(() => officers.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [unique("club_items_run_ref_uq").on(t.runId, t.ref).nullsNotDistinct(), index("club_items_meeting_idx").on(t.meetingId)],
).enableRLS();

/** members: the club's weekly meetings. officers: the officers' own, with a list of things to talk about. */
export const MEETING_KINDS = ["members", "officers"] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export type MeetingPart = "details" | "body";
export type MeetingDetails = { topic: string | null; lead: string | null };

/** What's planned for one of the club's events. The event has its name, date, time and place, and its ref (e12) names the meeting too. */
export const meetings = pgTable("meetings", {
  id: uuid("id").primaryKey().defaultRandom(),
  itemId: uuid("item_id").notNull().unique().references((): AnyPgColumn => clubItems.id, { onDelete: "cascade" }),
  kind: text("kind").$type<MeetingKind>().notNull().default("members"),
  topic: text("topic"),
  /** Who's leading it, as people write it: "Zach and Owen". */
  lead: text("lead"),
  /** The page itself, in markdown, agenda included. Its tasks are items of their own. */
  body: text("body").notNull().default(""),
  /** The club doc it was brought in from. */
  docUrl: text("doc_url"),
  ...timestamps,
}, (t) => [check("meetings_kind_ck", sql`${t.kind} in ('members', 'officers')`)]).enableRLS();

/** Things for officers to talk about. An open one belongs to no meeting, so it's on the next one until someone ticks it. */
export const meetingTopics = pgTable(
  "meeting_topics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The test run it belongs to; null for the club's own. */
    runId: uuid("run_id").references((): AnyPgColumn => testRuns.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    /** Who added it: an officer, or the club's agent. */
    actor: text("actor").$type<"agent" | "officer">().notNull(),
    officerId: uuid("officer_id").references(() => officers.id, { onDelete: "set null" }),
    /** The officer's own agent, like "Claude", when it added this for them. */
    via: text("via"),
    /** The messages it came from. */
    sourceIds: uuid("source_ids").array().notNull().default(sql`'{}'::uuid[]`),
    /** The meeting where it was talked about. */
    meetingId: uuid("meeting_id").references(() => meetings.id, { onDelete: "set null" }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("meeting_topics_meeting_idx").on(t.meetingId)],
).enableRLS();
export type MeetingTopic = typeof meetingTopics.$inferSelect;

/** One online meeting the bot sat in on. Only the words are kept, never the audio. */
export const recordings = pgTable(
  "recordings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Set when the first words come in. */
    meetingId: uuid("meeting_id").references(() => meetings.id, { onDelete: "cascade" }),
    /** The Discord voice channel's name. */
    channel: text("channel").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [index("recordings_meeting_idx").on(t.meetingId)],
).enableRLS();
export type Recording = typeof recordings.$inferSelect;

/** What one person said before pausing. */
export const recordingLines = pgTable(
  "recording_lines",
  {
    recordingId: uuid("recording_id").notNull().references(() => recordings.id, { onDelete: "cascade" }),
    /** The bot's own count, so sending one twice saves it once. Not the order: that's `at`. */
    n: integer("n").notNull(),
    /** When they began, in ms since the recording did. */
    at: integer("at").notNull(),
    seconds: real("seconds").notNull(),
    discordUserId: text("discord_user_id").notNull(),
    /** Their name when it was recorded. */
    speaker: text("speaker").notNull(),
    /** Empty if there were no words in it. */
    text: text("text").notNull(),
    /** What writing it out cost, in dollars. */
    cost: real("cost"),
  },
  (t) => [primaryKey({ columns: [t.recordingId, t.n] })],
).enableRLS();

/** Every change to a meeting's plan, with how that part was before, so any of them can be put back. */
export const meetingEdits = pgTable(
  "meeting_edits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    meetingId: uuid("meeting_id").notNull().references(() => meetings.id, { onDelete: "cascade" }),
    /** When it began: saves by the same person soon after are part of it. */
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    officerId: uuid("officer_id").references(() => officers.id, { onDelete: "set null" }),
    /** The officer's own agent, like "Claude", when it made the change for them. */
    via: text("via"),
    part: text("part").$type<MeetingPart>().notNull(),
    before: jsonb("before").$type<MeetingDetails | string>().notNull(),
  },
  (t) => [index("meeting_edits_meeting_idx").on(t.meetingId, t.at)],
).enableRLS();
export type Meeting = typeof meetings.$inferSelect;
export type MeetingEdit = typeof meetingEdits.$inferSelect;

/** The agent's daily summary of what the club is working on. */
export const clubBriefs = pgTable(
  "club_briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The test run it belongs to; null for the club's own. */
    runId: uuid("run_id").references(() => testRuns.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD, Eastern time. */
    day: text("day").notNull(),
    text: text("text").notNull(),
    /** What the refs in the text point to: m12 → capture id, d3 → doc section id. */
    refs: jsonb("refs").$type<Record<string, string>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("club_briefs_run_day_uq").on(t.runId, t.day).nullsNotDistinct()],
).enableRLS();

/** What the agent learned from looking back at its own work, once a week and at the end of a semester. Only that wakeup writes here. */
export const clubReflections = pgTable(
  "club_reflections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The test run it belongs to; null for the club's own. */
    runId: uuid("run_id").references(() => testRuns.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"week" | "semester">().notNull(),
    /** The last day it looks back on, YYYY-MM-DD, Eastern time. */
    day: text("day").notNull(),
    /** What happened and what came of it. Later reflections read it. Empty if there was nothing to say. */
    text: text("text").notNull(),
    /** Every lesson that still applies, earlier ones included. The latest row's are shown to the agent each time it wakes up. */
    lessons: text("lessons").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("club_reflections_run_kind_day_uq").on(t.runId, t.kind, t.day).nullsNotDistinct()],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// Google Drive: a copy of the club folder, sent by the Apps Script in integrations/drive-sync
// ---------------------------------------------------------------------------------------------

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

export const driveFiles = pgTable("drive_files", {
  /** Google's file id. */
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  mimeType: text("mime_type").notNull(),
  /** Folder names from the club folder down, e.g. "Fall 2026/Slides". */
  path: text("path").notNull().default(""),
  url: text("url"),
  owner: text("owner"),
  lastModifiedBy: text("last_modified_by"),
  createdTime: timestamp("created_time", { withTimezone: true }).notNull(),
  modifiedTime: timestamp("modified_time", { withTimezone: true }).notNull(),
  /** Set when the file changed after its text was last copied; the first unsynced change. Null when up to date. */
  staleSince: timestamp("stale_since", { withTimezone: true }),
  /** modifiedTime of the version whose text we have. */
  textVersion: timestamp("text_version", { withTimezone: true }),
  textError: text("text_error"),
  /** Deleted, or moved out of the club folder. */
  removedAt: timestamp("removed_at", { withTimezone: true }),
  ...timestamps,
}).enableRLS();

/** File text split by heading. Sections with logins or billing details are never stored. */
export const driveSections = pgTable(
  "drive_sections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fileId: text("file_id")
      .notNull()
      .references(() => driveFiles.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    /** Headings above this text, e.g. "Roles > President". */
    heading: text("heading").notNull(),
    text: text("text").notNull(),
    /** When this version of the doc was saved, and when the next one replaced it. The current one has no `until`. */
    since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
    until: timestamp("until", { withTimezone: true }),
    search: tsvector("search").generatedAlwaysAs(
      sql`setweight(to_tsvector('english', heading), 'A') || setweight(to_tsvector('english', text), 'B')`,
    ),
  },
  (t) => [
    uniqueIndex("drive_sections_version_uq").on(t.fileId, t.since, t.position),
    index("drive_sections_search_idx").using("gin", t.search),
  ],
).enableRLS();

/** Everything that happened in the folder, from Google's activity log. */
export const driveEvents = pgTable(
  "drive_events",
  {
    /** Built from the event itself, so reading the same activity twice saves it once. */
    key: text("key").primaryKey(),
    action: text("action").notNull(),
    fileId: text("file_id"),
    title: text("title"),
    actor: text("actor"),
    detail: text("detail"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("drive_events_at_idx").on(t.at)],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// Google Calendar: kept in step by the Apps Script in integrations/calendar-sync
// ---------------------------------------------------------------------------------------------

/** Times are Eastern, HH:MM; no start means all day. */
export type CalendarContent = { title: string; date: string; start: string | null; end: string | null; location: string | null; notes: string | null };

/** Which Google event belongs to which of the club's events. */
export const calendarEvents = pgTable(
  "calendar_events",
  {
    itemId: uuid("item_id")
      .primaryKey()
      .references(() => clubItems.id, { onDelete: "cascade" }),
    calendarId: text("calendar_id").notNull(),
    /** Events the app made use the item's id without dashes, so the same one can't be added twice. */
    eventId: text("event_id").notNull(),
    /** What Google had when we last looked. A difference shows which side changed. */
    content: jsonb("content").$type<CalendarContent>().notNull(),
    /** Not on the calendar anymore. */
    gone: boolean("gone").notNull().default(false),
    /** Someone deleted it there, so the agent shouldn't add it again. */
    deletedInGoogle: boolean("deleted_in_google").notNull().default(false),
    /** The last thing a person did to it in Google, for the agent's daily review. */
    change: text("change"),
    changedAt: timestamp("changed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("calendar_events_event_uq").on(t.calendarId, t.eventId)],
).enableRLS();

// ---------------------------------------------------------------------------------------------
// Email: sent by the Apps Script in integrations/gmail-sync
// ---------------------------------------------------------------------------------------------

/** What a capture doesn't hold about an email. The capture's external_ref is Gmail's message id. */
export const emails = pgTable(
  "emails",
  {
    captureId: uuid("capture_id")
      .primaryKey()
      .references(() => captures.id, { onDelete: "cascade" }),
    threadId: text("thread_id").notNull(),
    subject: text("subject").notNull(),
    fromAddress: text("from_address").notNull(),
    /** Where a reply goes, if the sender asked for a different address. */
    replyTo: text("reply_to"),
    to: text("to").array().notNull(),
    cc: text("cc").array().notNull(),
    /** Sent from the club's Gmail account. Gmail tells us this; the From line is never trusted for it. */
    fromClub: boolean("from_club").notNull(),
    /** Holds words written outside the club, so the agent may not remove or change things because of it. */
    outside: boolean("outside").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("emails_thread_idx").on(t.threadId, t.sentAt)],
).enableRLS();

/**
 * draft → approved → sending → sent, drafted, failed or unknown. Only an officer moves a reply out of "draft", and only
 * the Gmail script moves it out of "approved", once. Failed means it certainly didn't happen; unknown is never retried.
 */
export const REPLY_STATUSES = ["draft", "approved", "sending", "sent", "drafted", "failed", "unknown", "discarded", "replaced"] as const;
export const replyStatus = pgEnum("reply_status", REPLY_STATUSES);

/** Who clicked what on a reply, and when. */
export type ReplyClick = { at: string; officerId: string; name: string; did: "send" | "draft" | "cancel" | "discard" | "mark_done" | "mark_not_done" | "posted"; /** Their own agent, if it did this for them. */ via?: string | null };

export const DRAFT_KINDS = ["email", "discord", "instagram"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
/** Still waiting for someone or something. A task has at most one of these. */
export const OPEN_REPLY = ["draft", "approved", "sending", "failed", "unknown"] as const satisfies readonly (typeof REPLY_STATUSES)[number][];

/** What's written for a task and still has to go out: an email reply, a Discord post or an Instagram caption. */
export const replyDrafts = pgTable(
  "reply_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The test run it belongs to; null for a real one. */
    runId: uuid("run_id").references(() => testRuns.id, { onDelete: "cascade" }),
    /** The task it belongs to. Null only for replies handled before drafts lived on tasks. */
    itemId: uuid("item_id").references(() => clubItems.id, { onDelete: "cascade" }),
    kind: text("kind").$type<DraftKind>().notNull().default("email"),
    /** Where a Discord post goes, like "announcements". */
    channel: text("channel"),
    /** The email it answers. */
    captureId: uuid("capture_id").references(() => captures.id, { onDelete: "cascade" }),
    threadId: text("thread_id"),
    /** For a post, the task's title when it was started. */
    subject: text("subject").notNull(),
    to: text("to").array().notNull(),
    /** Everyone else on the email. Copied only if the officer ticks the box. */
    others: text("others").array().notNull(),
    cc: text("cc").array().notNull().default(sql`'{}'::text[]`),
    text: text("text").notNull(),
    status: replyStatus("status").notNull().default("draft"),
    /** What the officer chose: send it, or put it in Gmail as a draft. */
    mode: text("mode").$type<"send" | "draft">(),
    clicks: jsonb("clicks").$type<ReplyClick[]>().notNull().default(sql`'[]'::jsonb`),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    /** When the script took it. It's never handed out again after this. */
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    error: text("error"),
    createdInBatch: text("created_in_batch"),
    /** Who last wrote in it. Null while it's as the club's agent left it. */
    editedById: uuid("edited_by_id").references(() => officers.id, { onDelete: "set null" }),
    editedVia: text("edited_via"),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index("reply_drafts_item_idx").on(t.itemId),
    uniqueIndex("reply_drafts_open_uq").on(t.itemId).where(sql`${t.status} in ('draft', 'approved', 'sending', 'failed', 'unknown')`),
    check("reply_drafts_kind_ck", sql`${t.kind} in ('discord', 'instagram') or (${t.kind} = 'email' and ${t.captureId} is not null and ${t.threadId} is not null)`),
    index("reply_drafts_status_idx").on(t.status, t.updatedAt),
    index("reply_drafts_thread_idx").on(t.threadId),
    // A test run's reply can never be approved, so it can never reach Gmail.
    check("reply_drafts_sandbox_ck", sql`${t.runId} is null or ${t.status} in ('draft', 'discarded', 'replaced')`),
  ],
).enableRLS();

/** Per-collector cursor, e.g. the last Discord message id read in #officers. */
export const syncState = pgTable("sync_state", {
  key: text("key").primaryKey(),
  cursor: text("cursor"),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastError: text("last_error"),
  meta: jsonb("meta").$type<Record<string, unknown>>(),
}).enableRLS();

export const ACTIVITY_ACTIONS = [
  "created", "changed", "done", "reopened", "deleted", "restored", "published",
  "drafted_reply", "sent_reply", "put_in_gmail", "took_back_reply", "discarded_reply", "posted_draft",
] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

/** Agents that officers have connected through the MCP server, so their changes can carry the agent's name. */
export const agentClients = pgTable("agent_clients", {
  /** Supabase Auth's id for the app that connected. */
  clientId: text("client_id").primaryKey(),
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS();

/** Who did what to the club's own items and replies. Test runs aren't recorded. */
export const clubActivity = pgTable(
  "club_activity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** google: a person edited the event in Google Calendar, which doesn't say who. */
    actor: text("actor").$type<"agent" | "officer" | "google">().notNull(),
    officerId: uuid("officer_id").references(() => officers.id, { onDelete: "set null" }),
    /** The officer's own agent, like "Claude", when it made the change for them. */
    via: text("via"),
    action: text("action").$type<ActivityAction>().notNull(),
    itemId: uuid("item_id").references(() => clubItems.id, { onDelete: "cascade" }),
    replyId: uuid("reply_id").references(() => replyDrafts.id, { onDelete: "cascade" }),
    detail: text("detail"),
  },
  (t) => [
    index("club_activity_at_idx").on(t.at, t.id),
    index("club_activity_item_idx").on(t.itemId, t.at),
    check("club_activity_about_ck", sql`num_nonnulls(${t.itemId}, ${t.replyId}) = 1`),
  ],
).enableRLS();

export type AgentClient = typeof agentClients.$inferSelect;
export type ClubActivity = typeof clubActivity.$inferSelect;
export type ClubRole = (typeof CLUB_ROLES)[number];
export type Officer = typeof officers.$inferSelect;
export type NewOfficer = typeof officers.$inferInsert;
export type OfficerAuthUser = typeof officerAuthUsers.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type NewTask = typeof tasks.$inferInsert;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskActivity = typeof taskActivity.$inferSelect;
export type Capture = typeof captures.$inferSelect;
export type AgentAction = typeof agentActions.$inferSelect;
export type ActionType = (typeof ACTION_TYPES)[number];
export type DriveFile = typeof driveFiles.$inferSelect;
export type DriveSection = typeof driveSections.$inferSelect;
export type DriveEvent = typeof driveEvents.$inferSelect;
export type Email = typeof emails.$inferSelect;
export type ReplyDraft = typeof replyDrafts.$inferSelect;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type TestRun = typeof testRuns.$inferSelect;
export type ClubItem = typeof clubItems.$inferSelect;
