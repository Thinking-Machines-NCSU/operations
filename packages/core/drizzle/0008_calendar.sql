ALTER TYPE "public"."capture_source" ADD VALUE 'calendar';--> statement-breakpoint
CREATE TABLE "calendar_events" (
	"item_id" uuid PRIMARY KEY NOT NULL,
	"calendar_id" text NOT NULL,
	"event_id" text NOT NULL,
	"content" jsonb NOT NULL,
	"gone" boolean DEFAULT false NOT NULL,
	"deleted_in_google" boolean DEFAULT false NOT NULL,
	"change" text,
	"changed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "calendar_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "calendar" text;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_item_id_club_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."club_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "calendar_events_event_uq" ON "calendar_events" USING btree ("calendar_id","event_id");