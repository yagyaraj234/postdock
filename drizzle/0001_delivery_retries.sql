ALTER TABLE "posts" ADD COLUMN "retry_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;