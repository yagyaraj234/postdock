ALTER TABLE "posts" ADD COLUMN "public_reply_after_dm" text;--> statement-breakpoint
ALTER TABLE "rules" ADD COLUMN "public_replies" text[];