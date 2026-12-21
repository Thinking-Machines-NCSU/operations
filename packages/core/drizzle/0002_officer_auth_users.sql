CREATE TABLE "officer_auth_users" (
	"auth_user_id" uuid PRIMARY KEY NOT NULL,
	"officer_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "officer_auth_users" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "officer_auth_users" ADD CONSTRAINT "officer_auth_users_officer_id_officers_id_fk" FOREIGN KEY ("officer_id") REFERENCES "public"."officers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "officer_auth_users_officer_idx" ON "officer_auth_users" USING btree ("officer_id");