CREATE TABLE "flow_events" (
	"account_id" uuid NOT NULL,
	"event_id" text NOT NULL,
	"kind" text NOT NULL,
	"run_id" uuid,
	"node_id" text,
	"data" jsonb,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flow_events_account_id_event_id_pk" PRIMARY KEY("account_id","event_id")
);
--> statement-breakpoint
CREATE TABLE "flow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"participant_id" text NOT NULL,
	"source_event_id" text NOT NULL,
	"media_id" text,
	"node_id" text NOT NULL,
	"status" text NOT NULL,
	"state" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flow_runs_account_id_id_unique" UNIQUE("account_id","id"),
	CONSTRAINT "flow_runs_account_id_source_event_id_unique" UNIQUE("account_id","source_event_id")
);
--> statement-breakpoint
CREATE TABLE "flow_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"flow_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"flow" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flow_versions_flow_id_id_unique" UNIQUE("flow_id","id"),
	CONSTRAINT "flow_versions_account_id_id_unique" UNIQUE("account_id","id"),
	CONSTRAINT "flow_versions_flow_id_revision_unique" UNIQUE("flow_id","revision")
);
--> statement-breakpoint
CREATE TABLE "flows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"request_hash" text NOT NULL,
	"name" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"draft" jsonb NOT NULL,
	"active_version_id" uuid,
	"enabled" boolean DEFAULT false NOT NULL,
	"enabled_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flows_request_id_unique" UNIQUE("request_id"),
	CONSTRAINT "flows_account_id_id_unique" UNIQUE("account_id","id")
);
--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "node_id" text;--> statement-breakpoint
ALTER TABLE "flow_events" ADD CONSTRAINT "flow_events_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_events" ADD CONSTRAINT "events_run" FOREIGN KEY ("account_id","run_id") REFERENCES "public"."flow_runs"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_runs" ADD CONSTRAINT "runs_version" FOREIGN KEY ("account_id","version_id") REFERENCES "public"."flow_versions"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flow_versions" ADD CONSTRAINT "versions_flow" FOREIGN KEY ("account_id","flow_id") REFERENCES "public"."flows"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flows" ADD CONSTRAINT "flows_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flows" ADD CONSTRAINT "flows_active_version" FOREIGN KEY ("id","active_version_id") REFERENCES "public"."flow_versions"("flow_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "participant_runs" ON "flow_runs" USING btree ("account_id","participant_id","status");--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_run" FOREIGN KEY ("account_id","run_id") REFERENCES "public"."flow_runs"("account_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_run_id_node_id_kind_unique" UNIQUE("run_id","node_id","kind");