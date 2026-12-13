ALTER TABLE "accounts" ADD COLUMN "initial_followers" integer;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "followers_since" timestamp with time zone;