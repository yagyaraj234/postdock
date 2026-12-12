CREATE TABLE "instagram_comments" (
	"profile_id" text NOT NULL,
	"comment_id" text NOT NULL,
	CONSTRAINT "instagram_comments_profile_id_comment_id_pk" PRIMARY KEY("profile_id","comment_id")
);

--> statement-breakpoint
INSERT INTO instagram_comments (profile_id, comment_id)
SELECT DISTINCT a.external_id, p.comment_id
FROM posts p JOIN accounts a ON a.id = p.account_id
WHERE p.channel = 'instagram' AND p.comment_id IS NOT NULL
ON CONFLICT DO NOTHING;
