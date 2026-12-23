CREATE TABLE "club_briefs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"day" text NOT NULL,
	"text" text NOT NULL,
	"refs" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_briefs_run_day_uq" UNIQUE NULLS NOT DISTINCT("run_id","day")
);
--> statement-breakpoint
ALTER TABLE "club_briefs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "test_items_run_ref_uq";--> statement-breakpoint
ALTER TABLE "club_items" ALTER COLUMN "run_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "deleted_by_id" uuid;--> statement-breakpoint
ALTER TABLE "test_runs" ADD COLUMN "live" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "club_briefs" ADD CONSTRAINT "club_briefs_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_items" ADD CONSTRAINT "club_items_deleted_by_id_officers_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."officers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_items" ADD CONSTRAINT "club_items_run_ref_uq" UNIQUE NULLS NOT DISTINCT("run_id","ref");