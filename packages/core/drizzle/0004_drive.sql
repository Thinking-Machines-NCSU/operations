ALTER TYPE "public"."capture_source" ADD VALUE 'google_drive';--> statement-breakpoint
CREATE TABLE "drive_events" (
	"key" text PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"file_id" text,
	"title" text,
	"actor" text,
	"detail" text,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drive_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "drive_files" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"mime_type" text NOT NULL,
	"path" text DEFAULT '' NOT NULL,
	"url" text,
	"owner" text,
	"last_modified_by" text,
	"created_time" timestamp with time zone NOT NULL,
	"modified_time" timestamp with time zone NOT NULL,
	"stale_since" timestamp with time zone,
	"text_version" timestamp with time zone,
	"text_error" text,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drive_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "drive_sections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" text NOT NULL,
	"position" integer NOT NULL,
	"heading" text NOT NULL,
	"text" text NOT NULL,
	"search" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', heading), 'A') || setweight(to_tsvector('english', text), 'B')) STORED
);
--> statement-breakpoint
ALTER TABLE "drive_sections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "drive_sections" ADD CONSTRAINT "drive_sections_file_id_drive_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."drive_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drive_events_at_idx" ON "drive_events" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_sections_file_position_uq" ON "drive_sections" USING btree ("file_id","position");--> statement-breakpoint
CREATE INDEX "drive_sections_search_idx" ON "drive_sections" USING gin ("search");