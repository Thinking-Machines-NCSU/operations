DROP INDEX "drive_sections_file_position_uq";--> statement-breakpoint
ALTER TABLE "drive_sections" ADD COLUMN "since" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "drive_sections" ADD COLUMN "until" timestamp with time zone;--> statement-breakpoint
UPDATE "drive_sections" SET "since" = coalesce("drive_files"."text_version", "drive_files"."modified_time") FROM "drive_files" WHERE "drive_files"."id" = "drive_sections"."file_id";--> statement-breakpoint
CREATE UNIQUE INDEX "drive_sections_version_uq" ON "drive_sections" USING btree ("file_id","since","position");