ALTER TABLE "test_items" RENAME TO "club_items";--> statement-breakpoint
ALTER TABLE "club_items" DROP CONSTRAINT "test_items_run_id_test_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "club_items" ADD CONSTRAINT "club_items_run_id_test_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."test_runs"("id") ON DELETE cascade ON UPDATE no action;