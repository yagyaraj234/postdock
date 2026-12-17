CREATE TABLE "beta_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"caption" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "beta_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	CONSTRAINT "beta_users_email_unique" UNIQUE("email"),
	CONSTRAINT "beta_users_workspace_id_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
CREATE TABLE "beta_workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "beta_drafts" ADD CONSTRAINT "beta_drafts_workspace_id_beta_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."beta_workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_sessions" ADD CONSTRAINT "beta_sessions_user_id_beta_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."beta_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "beta_users" ADD CONSTRAINT "beta_users_workspace_id_beta_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."beta_workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "beta_drafts_workspace_id_created_at_index" ON "beta_drafts" USING btree ("workspace_id","created_at");