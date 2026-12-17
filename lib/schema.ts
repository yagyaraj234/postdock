import { sql } from "drizzle-orm";
import type { SelectResultFields } from "drizzle-orm/query-builders/select.types";
import {
  pgTable,
  check,
  primaryKey,
  text,
  uuid,
  boolean,
  timestamp,
  index,
  unique,
  integer,
  jsonb,
} from "drizzle-orm/pg-core";

import { channels, kinds, statuses } from "./channels";
export const accounts = pgTable(
  "accounts",
  {
    id: uuid().defaultRandom().primaryKey(),
    channel: text({ enum: channels }).notNull(),
    externalId: text("external_id").notNull(),
    name: text().notNull(),
    token: text(),
    refreshToken: text("refresh_token"),
    instagramConfigId: text("instagram_config_id"),
    instagramEvidence: jsonb("instagram_evidence").$type<{
      checkedAt: string;
      simulated: boolean;
      comments?: boolean;
      messages?: boolean;
      postbacks?: boolean;
    }>(),
    initialFollowers: integer("initial_followers"),
    followersSince: timestamp("followers_since", { withTimezone: true }),
    refreshFailedAt: timestamp("refresh_failed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
  },
  (t) => [unique().on(t.channel, t.externalId)],
);
export const accountFields = {
  id: accounts.id,
  channel: accounts.channel,
  externalId: accounts.externalId,
  name: accounts.name,
  expiresAt: accounts.expiresAt,
  refreshFailedAt: accounts.refreshFailedAt,
  connected: sql<boolean>`${accounts.token} is not null`,
};
export type Account = SelectResultFields<typeof accountFields> & {
  instagramCapabilities?: import("./accounts").InstagramCapabilities;
};
const time = (name: string) => timestamp(name, { withTimezone: true });
export const instagramContainerStates = ["PUBLISHED", "FINISHED", "IN_PROGRESS", "EXPIRED", "ERROR"] as const;
export const posts = pgTable(
  "posts",
  {
    id: uuid().defaultRandom().primaryKey(),
    accountId: uuid("account_id").references(() => accounts.id),
    channel: text({ enum: channels }).notNull(),
    kind: text({ enum: kinds }).notNull(),
    body: text().notNull(),
    mediaUrl: text("media_url"),
    coverUrl: text("cover_url"),
    mediaUrls: text("media_urls").array(),
    r2Media: jsonb("r2_media").$type<{ id: string; kind: "image" | "video"; locationId?: string; role?: "cover" }[]>(),
    r2UploadExpiresAt: time("r2_upload_expires_at"),
    r2CleanupAt: time("r2_cleanup_at"),
    r2CleanupCompletedAt: time("r2_cleanup_completed_at"),
    r2CleanupError: text("r2_cleanup_error"),
    r2MediaRecoverable: boolean("r2_media_recoverable").default(false).notNull(),
    isAiGenerated: boolean("is_ai_generated").notNull().default(false),
    status: text({ enum: statuses }).notNull(),
    scheduledAt: time("scheduled_at"),
    holdAfter: time("hold_after"),
    retryAt: time("retry_at"),
    retryCount: integer("retry_count").notNull().default(0),
    updatedAt: time("updated_at").defaultNow().notNull(),
    remoteId: text("remote_id"),
    instagramContainerId: text("instagram_container_id"),
    instagramPublishStartedAt: time("instagram_publish_started_at"),
    instagramDispatchDisconnected: boolean("instagram_dispatch_disconnected").notNull().default(false),
    instagramContainerStatus: text("instagram_container_status", { enum: [...instagramContainerStates, "REJECTED"] }),
    instagramReconcileAt: time("instagram_reconcile_at"),
    commentId: text("comment_id"),
    publicReplyAfterDm: text("public_reply_after_dm"),
    // Preserve attribution when a rule is edited or deleted.
    sourceMediaId: text("source_media_id"),
    ruleId: uuid("rule_id"),
    automation: jsonb().$type<{
      keyword?: string;
      trigger?: CommentTrigger;
      reply?: string;
      publicReplies?: string[];
      dm?: string;
    }>(),
    requestId: text("request_id").unique(),
    requestHash: text("request_hash"),
    revision: integer().default(1).notNull(),
    error: text(),
  },
  (t) => [
    index("due_posts").on(t.status, t.scheduledAt),
    index("due_r2_cleanup").on(t.r2CleanupAt).where(sql`${t.r2CleanupAt} is not null`),
    index("due_instagram_reconciliation").on(t.instagramReconcileAt).where(sql`${t.instagramReconcileAt} is not null`),
    index("posts_r2_media").using("gin", t.r2Media),
  ],
);
export const r2MediaDiscards = pgTable("r2_media_discards", {
  id: uuid().primaryKey(),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  locationId: text("location_id").notNull(),
  deletedAt: time("deleted_at"),
});

export const instagramComments = pgTable(
  "instagram_comments",
  {
    profileId: text("profile_id").notNull(),
    commentId: text("comment_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.commentId] })],
);
// Retain the creation key after deletion so a delayed retry cannot restore a rule.
export const ruleRequests = pgTable("rule_requests", {
  requestId: uuid("request_id").primaryKey(),
  requestHash: text("request_hash").notNull(),
  ruleId: uuid("rule_id").defaultRandom().notNull(),
});
export type CommentTrigger =
  | { type: "keywords"; keywords: string[] }
  | { type: "any_comment" };

export const rules = pgTable("rules", {
  id: uuid().defaultRandom().primaryKey(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  keyword: text().notNull(),
  trigger: jsonb().$type<CommentTrigger>(),
  mediaId: text("media_id"),
  reply: text(),
  publicReplies: text("public_replies").array(),
  dm: text(),
  enabled: boolean().default(true).notNull(),
  revision: integer().default(1).notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
});
export type Post = typeof posts.$inferSelect;
export type Rule = typeof rules.$inferSelect;

export const mcpGrantScopes = ["read", "schedule", "schedule_with_replies", "schedule_and_manage_replies"] as const;
export const mcpOAuthGrants = pgTable("mcp_oauth_grants", {
  id: uuid().defaultRandom().primaryKey(),
  requestHash: text("request_hash").notNull().unique(),
  codeHash: text("code_hash").notNull().unique(),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  resource: text().notNull(),
  challenge: text().notNull(),
  scope: text({ enum: mcpGrantScopes }).notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
  codeExpiresAt: time("code_expires_at").notNull(),
  grantExpiresAt: time("grant_expires_at").notNull(),
  accessHash: text("access_hash").unique(),
  accessExpiresAt: time("access_expires_at"),
  revokedAt: time("revoked_at"),
});

export const mcpOAuthRefreshTokens = pgTable("mcp_oauth_refresh_tokens", {
  hash: text().primaryKey(),
  grantId: uuid("grant_id").notNull().references(() => mcpOAuthGrants.id, { onDelete: "cascade" }),
  usedAt: time("used_at"),
}, (t) => [index().on(t.grantId)]);

// The draft-only SaaS beta intentionally does not share owner tables or jobs.
export const betaWorkspaces = pgTable("beta_workspaces", {
  id: uuid().defaultRandom().primaryKey(),
  name: text().notNull(),
});
export const betaUsers = pgTable("beta_users", {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  workspaceId: uuid("workspace_id").notNull().unique()
    .references(() => betaWorkspaces.id, { onDelete: "cascade" }),
});
export const betaSessions = pgTable("beta_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => betaUsers.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (t) => [index().on(t.userId)]);
export const betaDrafts = pgTable(
  "beta_drafts",
  {
    id: uuid().defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull()
      .references(() => betaWorkspaces.id, { onDelete: "cascade" }),
    caption: text().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index().on(t.workspaceId, t.createdAt)],
);

// One pending invitation or recovery code per normalized email. Recovery also
// binds the original account so deleting it invalidates the pending code.
export const betaCodes = pgTable("beta_codes", {
  email: text().primaryKey(),
  purpose: text({ enum: ["invite", "reset"] }).notNull(),
  userId: uuid("user_id").references(() => betaUsers.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  expiresAt: time("expires_at").notNull(),
}, (t) => [
  check("beta_codes_recipient", sql`(${t.purpose} = 'invite' AND ${t.userId} IS NULL)
    OR (${t.purpose} = 'reset' AND ${t.userId} IS NOT NULL)`),
]);
