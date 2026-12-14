CREATE TABLE "mcp_oauth_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_hash" text NOT NULL,
	"code_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text NOT NULL,
	"challenge" text NOT NULL,
	"scope" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"code_expires_at" timestamp with time zone NOT NULL,
	"grant_expires_at" timestamp with time zone NOT NULL,
	"access_hash" text,
	"access_expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "mcp_oauth_grants_request_hash_unique" UNIQUE("request_hash"),
	CONSTRAINT "mcp_oauth_grants_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "mcp_oauth_grants_access_hash_unique" UNIQUE("access_hash")
);
