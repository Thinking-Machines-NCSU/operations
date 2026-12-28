CREATE TABLE "club_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"officer_id" uuid,
	"action" text NOT NULL,
	"item_id" uuid,
	"reply_id" uuid,
	"detail" text,
	CONSTRAINT "club_activity_about_ck" CHECK (num_nonnulls("club_activity"."item_id", "club_activity"."reply_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "club_activity" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "done_by_id" uuid;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "why" text;--> statement-breakpoint
ALTER TABLE "officers" ADD COLUMN "timeline_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "club_activity" ADD CONSTRAINT "club_activity_officer_id_officers_id_fk" FOREIGN KEY ("officer_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_activity" ADD CONSTRAINT "club_activity_item_id_club_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."club_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_activity" ADD CONSTRAINT "club_activity_reply_id_reply_drafts_id_fk" FOREIGN KEY ("reply_id") REFERENCES "public"."reply_drafts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "club_activity_at_idx" ON "club_activity" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "club_activity_item_idx" ON "club_activity" USING btree ("item_id","at");--> statement-breakpoint
ALTER TABLE "club_items" ADD CONSTRAINT "club_items_done_by_id_officers_id_fk" FOREIGN KEY ("done_by_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;