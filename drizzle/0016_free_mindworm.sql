ALTER TABLE "posts" ADD COLUMN "instagram_container_id" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "instagram_publish_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "instagram_container_status" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "instagram_reconcile_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "due_instagram_reconciliation" ON "posts" USING btree ("instagram_reconcile_at") WHERE "posts"."instagram_reconcile_at" is not null;