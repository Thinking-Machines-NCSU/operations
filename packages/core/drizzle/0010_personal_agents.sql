CREATE TABLE "agent_clients" (
	"client_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_clients" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "club_activity" ADD COLUMN "via" text;