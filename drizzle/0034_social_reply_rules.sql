CREATE TABLE "social_reply_events" (
	"post_id" uuid NOT NULL,
	"comment_id" text NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "social_reply_events_post_id_comment_id_pk" PRIMARY KEY("post_id","comment_id")
);
--> statement-breakpoint
CREATE TABLE "social_reply_rules" (
	"post_id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"keyword" text NOT NULL,
	"reply" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"activated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_poll" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "social_reply_events" ADD CONSTRAINT "social_reply_events_post_id_social_reply_rules_post_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."social_reply_rules"("post_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_reply_rules" ADD CONSTRAINT "social_reply_rules_post_id_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "social_reply_rules" ADD CONSTRAINT "social_reply_rules_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;