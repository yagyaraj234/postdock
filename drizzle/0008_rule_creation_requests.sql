CREATE TABLE "rule_requests" (
	"request_id" uuid PRIMARY KEY NOT NULL,
	"request_hash" text NOT NULL,
	"rule_id" uuid DEFAULT gen_random_uuid() NOT NULL
);
