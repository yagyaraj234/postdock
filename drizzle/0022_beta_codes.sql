CREATE TABLE "beta_codes" (
	"email" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"user_id" uuid,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "beta_codes_recipient" CHECK (("beta_codes"."purpose" = 'invite' AND "beta_codes"."user_id" IS NULL)
    OR ("beta_codes"."purpose" = 'reset' AND "beta_codes"."user_id" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "beta_codes" ADD CONSTRAINT "beta_codes_user_id_beta_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."beta_users"("id") ON DELETE cascade ON UPDATE no action;