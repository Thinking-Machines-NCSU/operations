CREATE TABLE "club_reflections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid,
	"kind" text NOT NULL,
	"day" text NOT NULL,
	"text" text NOT NULL,
	"lessons" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_reflections_run_kind_day_uq" UNIQUE NULLS NOT DISTINCT("run_id","kind","day")
);
--> statement-breakpoint
ALTER TABLE "club_reflections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "club_items" ADD COLUMN "standing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "club_reflections" ADD CONSTRAINT "club_reflections_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;