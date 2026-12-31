CREATE TABLE "recording_lines" (
	"recording_id" uuid NOT NULL,
	"n" integer NOT NULL,
	"at" integer NOT NULL,
	"seconds" real NOT NULL,
	"discord_user_id" text NOT NULL,
	"speaker" text NOT NULL,
	"text" text NOT NULL,
	"cost" real,
	CONSTRAINT "recording_lines_recording_id_n_pk" PRIMARY KEY("recording_id","n")
);
--> statement-breakpoint
ALTER TABLE "recording_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "recordings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"meeting_id" uuid,
	"channel" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "recordings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "recording_lines" ADD CONSTRAINT "recording_lines_recording_id_recordings_id_fk" FOREIGN KEY ("recording_id") REFERENCES "public"."recordings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_meeting_id_meetings_id_fk" FOREIGN KEY ("meeting_id") REFERENCES "public"."meetings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "recordings_meeting_idx" ON "recordings" USING btree ("meeting_id");