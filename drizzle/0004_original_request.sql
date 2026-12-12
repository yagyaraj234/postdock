ALTER TABLE "posts" ADD COLUMN "request_hash" text;
--> statement-breakpoint
-- Reserve old UUIDs even when the original action cannot be reconstructed.
WITH canonical AS (
  SELECT DISTINCT ON (lower(request_id)) id, lower(request_id) AS key
  FROM posts WHERE request_id ~ '^[0-9A-Fa-f-]{36}$'
  ORDER BY lower(request_id), (request_id = lower(request_id)) DESC, id
)
UPDATE posts SET request_id = canonical.key FROM canonical
WHERE posts.id = canonical.id AND posts.request_id <> canonical.key;
