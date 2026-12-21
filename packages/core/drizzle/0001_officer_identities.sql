ALTER TABLE "officers" ALTER COLUMN "email" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "officers" ADD COLUMN "github_user_id" text;--> statement-breakpoint
ALTER TABLE "officers" ADD COLUMN "github_login" text;--> statement-breakpoint
ALTER TABLE "officers" ADD COLUMN "avatar_url" text;--> statement-breakpoint
ALTER TABLE "officers" ADD COLUMN "access_verified_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "officers_github_uq" ON "officers" USING btree ("github_user_id");