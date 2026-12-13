ALTER TABLE "accounts" ADD COLUMN "refresh_failed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "source_media_id" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "rule_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "automation" jsonb;