ALTER TABLE "accounts" ADD COLUMN "pacing" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "reply_started_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "account_reply_starts" ON "posts" USING btree ("account_id","reply_started_at") WHERE "posts"."reply_started_at" is not null;