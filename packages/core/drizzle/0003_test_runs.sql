CREATE TYPE "public"."test_item_kind" AS ENUM('task', 'event', 'memory');--> statement-breakpoint
CREATE TYPE "public"."test_run_status" AS ENUM('running', 'done', 'failed');--> statement-breakpoint
CREATE TABLE "test_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"kind" "test_item_kind" NOT NULL,
	"ref" text NOT NULL,
	"title" text NOT NULL,
	"notes" text,
	"role" "club_role",
	"assignee" text,
	"date" text,
	"start_time" text,
	"end_time" text,
	"location" text,
	"done" boolean DEFAULT false NOT NULL,
	"source_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_in_batch" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "test_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "test_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" "test_run_status" DEFAULT 'running' NOT NULL,
	"model" text NOT NULL,
	"channel_ids" text[] NOT NULL,
	"from_date" text NOT NULL,
	"to_date" text NOT NULL,
	"message_count" jsonb,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"usage" jsonb,
	"error" text,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "test_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "captures" ADD COLUMN "channel_id" text;--> statement-breakpoint
ALTER TABLE "test_items" ADD CONSTRAINT "test_items_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "test_runs" ADD CONSTRAINT "test_runs_created_by_id_officers_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "test_items_run_ref_uq" ON "test_items" USING btree ("run_id","ref");