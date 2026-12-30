CREATE EXTENSION IF NOT EXISTS vector;--> statement-breakpoint
CREATE TABLE "embeddings" (
	"hash" text PRIMARY KEY NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "embeddings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "test_runs" ADD COLUMN "search" text DEFAULT 'words' NOT NULL;--> statement-breakpoint
ALTER TABLE "test_runs" ADD COLUMN "pair_id" uuid;--> statement-breakpoint
ALTER TABLE "test_runs" ADD COLUMN "batches_done" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "test_runs" ADD COLUMN "paused_at" timestamp with time zone;