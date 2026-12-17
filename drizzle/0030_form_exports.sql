CREATE TABLE "export_mappings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"target" text NOT NULL,
	"field" text NOT NULL,
	"column" text NOT NULL,
	"purpose" text NOT NULL,
	CONSTRAINT "export_mappings_account_id_id_unique" UNIQUE("account_id","id")
);
--> statement-breakpoint
CREATE TABLE "form_exports" (
	"account_id" uuid NOT NULL,
	"submission_id" uuid NOT NULL,
	"mapping_id" uuid NOT NULL,
	"digest" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer NOT NULL,
	"pending" text,
	"due" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "form_exports_account_id_submission_id_pk" PRIMARY KEY("account_id","submission_id")
);
--> statement-breakpoint
ALTER TABLE "export_mappings" ADD CONSTRAINT "export_mappings_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "form_exports" ADD CONSTRAINT "export_mapping" FOREIGN KEY ("account_id","mapping_id") REFERENCES "public"."export_mappings"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "export_due" ON "form_exports" USING btree ("due") WHERE "form_exports"."due" is not null;