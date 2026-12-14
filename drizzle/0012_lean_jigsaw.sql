ALTER TABLE "posts" ADD COLUMN "media_urls" text[];--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "is_ai_generated" boolean DEFAULT false NOT NULL;