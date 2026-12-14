CREATE TABLE "r2_media_discards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"location_id" text NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "r2_cleanup_completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "r2_cleanup_error" text;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "r2_media_recoverable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "r2_media_discards" ADD CONSTRAINT "r2_media_discards_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;