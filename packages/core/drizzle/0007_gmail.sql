CREATE TYPE "public"."reply_status" AS ENUM('draft', 'approved', 'sending', 'sent', 'drafted', 'failed', 'unknown', 'discarded', 'replaced');--> statement-breakpoint
ALTER TYPE "public"."capture_source" ADD VALUE 'gmail';--> statement-breakpoint
CREATE TABLE "emails" (
	"capture_id" uuid PRIMARY KEY NOT NULL,
	"thread_id" text NOT NULL,
	"subject" text NOT NULL,
	"from_address" text NOT NULL,
	"reply_to" text,
	"to" text[] NOT NULL,
	"cc" text[] NOT NULL,
	"from_club" boolean NOT NULL,
	"outside" boolean NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "reply_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"capture_id" uuid NOT NULL,
	"thread_id" text NOT NULL,
	"subject" text NOT NULL,
	"to" text[] NOT NULL,
	"others" text[] NOT NULL,
	"cc" text[] DEFAULT '{}'::text[] NOT NULL,
	"text" text NOT NULL,
	"status" "reply_status" DEFAULT 'draft' NOT NULL,
	"mode" text,
	"clicks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"claimed_at" timestamp with time zone,
	"error" text,
	"created_in_batch" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reply_drafts_sandbox_ck" CHECK ("reply_drafts"."run_id" is null or "reply_drafts"."status" in ('draft', 'discarded', 'replaced'))
);
--> statement-breakpoint
ALTER TABLE "reply_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "emails" ADD CONSTRAINT "emails_capture_id_captures_id_fk" FOREIGN KEY ("capture_id") REFERENCES "public"."captures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reply_drafts" ADD CONSTRAINT "reply_drafts_capture_id_captures_id_fk" FOREIGN KEY ("capture_id") REFERENCES "public"."captures"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emails_thread_idx" ON "emails" USING btree ("thread_id","sent_at");--> statement-breakpoint
CREATE INDEX "reply_drafts_status_idx" ON "reply_drafts" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "reply_drafts_thread_idx" ON "reply_drafts" USING btree ("thread_id");