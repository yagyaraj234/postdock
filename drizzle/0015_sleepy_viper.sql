ALTER TABLE "posts" ADD COLUMN "r2_media" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "r2_upload_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "r2_cleanup_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "due_r2_cleanup" ON "posts" USING btree ("r2_cleanup_at") WHERE "posts"."r2_cleanup_at" is not null;--> statement-breakpoint
CREATE INDEX "posts_r2_media" ON "posts" USING gin ("r2_media");