CREATE TABLE "meeting_topics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"text" text NOT NULL,
	"actor" text NOT NULL,
	"officer_id" uuid,
	"via" text,
	"source_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"meeting_id" uuid,
	"done_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "meeting_topics" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reply_drafts" ALTER COLUMN "capture_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "reply_drafts" ALTER COLUMN "thread_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "meetings" ADD COLUMN "kind" text DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "item_id" uuid;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "kind" text DEFAULT 'email' NOT NULL;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "edited_by_id" uuid;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "edited_via" text;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "meeting_topics" ADD CONSTRAINT "meeting_topics_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_topics" ADD CONSTRAINT "meeting_topics_officer_id_officers_id_fk" FOREIGN KEY ("officer_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting_topics" ADD CONSTRAINT "meeting_topics_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "meeting_topics_meeting_idx" ON "meeting_topics" USING btree ("meeting_id");--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_item_id_club_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."club_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_edited_by_id_officers_id_fk" FOREIGN KEY ("edited_by_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reply_drafts_item_idx" ON "reply_drafts" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reply_drafts_open_uq" ON "reply_drafts" USING btree ("item_id") WHERE "reply_drafts"."status" in ('draft', 'approved', 'sending', 'failed', 'unknown');--> statement-breakpoint
ALTER TABLE "meetings" ADD CONSTRAINT "meetings_kind_ck" CHECK ("meetings"."kind" in ('members', 'officers'));--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_kind_ck" CHECK ("reply_drafts"."kind" in ('discord', 'instagram') or ("reply_drafts"."kind" = 'email' and "reply_drafts"."capture_id" is not null and "reply_drafts"."thread_id" is not null));--> statement-breakpoint
-- Replies already waiting get a task each, like the ones written from now on.
WITH "waiting" AS MATERIALIZED (
	SELECT "r"."id" AS "reply_id", gen_random_uuid() AS "item_id", "r"."capture_id", "r"."created_in_batch",
		(SELECT count(*) FROM "club_items" WHERE "run_id" IS NULL AND "kind" = 'task') + row_number() OVER (ORDER BY "r"."created_at", "r"."id") AS "n",
		coalesce(nullif(trim(regexp_replace("c"."author", '\s*<[^>]*>\s*$', '')), ''), "e"."from_address", "r"."to"[1], 'an email') AS "who",
		regexp_replace("r"."subject", '^(\s*re\s*:\s*)+', '', 'i') AS "what"
	FROM "reply_drafts" "r" JOIN "captures" "c" ON "c"."id" = "r"."capture_id" LEFT JOIN "emails" "e" ON "e"."capture_id" = "r"."capture_id"
	WHERE "r"."run_id" IS NULL AND "r"."item_id" IS NULL AND "r"."status" IN ('draft', 'approved', 'sending', 'failed', 'unknown')
), "added" AS (
	INSERT INTO "club_items" ("id", "kind", "ref", "title", "source_ids", "created_in_batch")
	SELECT "item_id", 'task', 't' || "n", left('Reply to ' || "who" || ' about ' || "what", 300), ARRAY["capture_id"], "created_in_batch" FROM "waiting"
)
UPDATE "reply_drafts" "r" SET "item_id" = "w"."item_id" FROM "waiting" "w" WHERE "r"."id" = "w"."reply_id";
