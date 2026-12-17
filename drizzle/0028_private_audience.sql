CREATE TABLE "audience_answers" (
	"account_id" uuid NOT NULL,
	"participant_id" text NOT NULL,
	"field" text NOT NULL,
	"purpose" text NOT NULL,
	"pending" text DEFAULT '' NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "audience_answers_account_id_participant_id_field_pending_pk" PRIMARY KEY("account_id","participant_id","field","pending")
);
--> statement-breakpoint
CREATE TABLE "audience_segments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"name" text NOT NULL,
	"field" text NOT NULL,
	"value" text,
	CONSTRAINT "audience_segments_account_id_name_unique" UNIQUE("account_id","name")
);
--> statement-breakpoint
ALTER TABLE "audience_answers" ADD CONSTRAINT "audience_answers_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audience_segments" ADD CONSTRAINT "audience_segments_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answers_expiry" ON "audience_answers" USING btree ("expires_at");