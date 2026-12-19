import { sql } from "drizzle-orm";
import type { SelectResultFields } from "drizzle-orm/query-builders/select.types";
import {
  pgTable,
  type PgTableExtraConfigValue,
  foreignKey,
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
  bigint,
} from "drizzle-orm/pg-core";

import type { Flow } from "./flow";
import { channels, kinds, statuses } from "./channels";

// Better Auth uses singular table names so its credential `account` table never
// collides with the plural social `accounts` table below.
export const authUsers = pgTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text(),
  ageConfirmed: boolean("age_confirmed"),
  termsVersion: text("terms_version"),
  privacyVersion: text("privacy_version"),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const authSessions = pgTable("session", {
  id: text().primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
}, (t) => [index("session_user").on(t.userId)]);
export const authAccounts = pgTable("account", {
  id: text().primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text(),
  password: text(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("account_user").on(t.userId)]);
export const authVerifications = pgTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("verification_identifier").on(t.identifier)]);
export const authRateLimits = pgTable("rate_limit", {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});
export const authEmailLimits = pgTable("auth_email_limit", {
  key: text().primaryKey(),
  count: integer().notNull(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [index("auth_email_limit_window").on(t.windowStart)]);

export const workspaces = pgTable("workspaces", {
  id: uuid().defaultRandom().primaryKey(),
  name: text().notNull(),
  // Null only for new public workspaces. The initial owner workspace uses a
  // stable key so legacy-cookie requests can find it before user migration.
  legacyKey: text("legacy_key").unique(),
  encryptedKey: text("encrypted_key").notNull(),
  keyVersion: integer("key_version").default(1).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
export const workspaceMembers = pgTable("workspace_members", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => authUsers.id, { onDelete: "cascade" }),
  role: text({ enum: ["owner", "member"] }).default("owner").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.workspaceId, t.userId] }),
  // Personal workspaces only: one membership per user until teams are designed.
  unique().on(t.userId),
  unique().on(t.workspaceId),
]);

export const accounts = pgTable(
  "accounts",
  {
    id: uuid().defaultRandom().primaryKey(),
    // Nullable only during the additive rolling migration. Application reads
    // allow null exclusively for the legacy owner context.
    workspaceId: uuid("workspace_id").references(() => workspaces.id),
    channel: text({ enum: channels }).notNull(),
    externalId: text("external_id").notNull(),
    name: text().notNull(),
    token: text(),
    refreshToken: text("refresh_token"),
    grantedScope: text("granted_scope"),
    instagramConfigId: text("instagram_config_id"),
    pacing: jsonb("pacing").$type<{
      revision: number;
      hourlyLimit: number;
      publicHourlyLimit: number;
      delaySeconds: number;
      cooldownSeconds: number;
      markRead: boolean;
    }>(),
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
  (t) => [
    // Global uniqueness is intentional: one social profile cannot be connected
    // by two workspaces. Do not scope this constraint to workspaceId.
    unique().on(t.channel, t.externalId),
    index("accounts_workspace").on(t.workspaceId),
  ],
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
  socialCapabilities?: ReturnType<typeof import("./social/capabilities").socialCapabilities>;
  instagramCapabilities?: import("./accounts").InstagramCapabilities;
};
const time = (name: string) => timestamp(name, { withTimezone: true });

export type FaqDocument = {
  question: string;
  source: string;
  language: string;
  tone: "direct" | "friendly";
  expiresAt: string;
};

export const flows = pgTable("flows", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  requestId: uuid("request_id").notNull().unique(),
  requestHash: text("request_hash").notNull(),
  name: text().notNull(),
  revision: integer().default(1).notNull(),
  draft: jsonb().$type<Flow>().notNull(),
  faq: jsonb().$type<{ draft: FaqDocument; approved?: FaqDocument }>(),
  copyReviewedRevision: integer("copy_reviewed_revision"),
  activeVersionId: uuid("active_version_id"),
  enabled: boolean().default(false).notNull(),
  enabledAt: time("enabled_at"),
  archivedAt: time("archived_at"),
  createdAt: time("created_at").defaultNow().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull(),
}, (t): PgTableExtraConfigValue[] => [
  unique().on(t.accountId, t.id),
  foreignKey({ name: "flows_active_version", columns: [t.id, t.activeVersionId],
    foreignColumns: [flowVersions.flowId, flowVersions.id] }),
]);

export const flowVersions = pgTable("flow_versions", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull(),
  flowId: uuid("flow_id").notNull(),
  revision: integer().notNull(),
  flow: jsonb().$type<Flow>().notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
}, (t) => [
  unique().on(t.flowId, t.id),
  unique().on(t.accountId, t.id),
  unique().on(t.flowId, t.revision),
  foreignKey({ name: "versions_flow", columns: [t.accountId, t.flowId], foreignColumns: [flows.accountId, flows.id] }),
]);

export const flowRuns = pgTable("flow_runs", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull(),
  versionId: uuid("version_id").notNull(),
  participantId: text("participant_id").notNull(),
  sourceEventId: text("source_event_id").notNull(),
  mediaId: text("media_id"),
  nodeId: text("node_id").notNull(),
  status: text().notNull(),
  state: jsonb().$type<Record<string, unknown>>().default({}).notNull(),
  expiresAt: time("expires_at").notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
  updatedAt: time("updated_at").defaultNow().notNull(),
}, (t) => [
  unique().on(t.accountId, t.id),
  unique().on(t.accountId, t.sourceEventId),
  index("participant_runs").on(t.accountId, t.participantId, t.status),
  foreignKey({ name: "runs_version", columns: [t.accountId, t.versionId],
    foreignColumns: [flowVersions.accountId, flowVersions.id] }),
]);

export const flowEvents = pgTable("flow_events", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  eventId: text("event_id").notNull(),
  kind: text().notNull(),
  runId: uuid("run_id"),
  nodeId: text("node_id"),
  data: jsonb().$type<Record<string, unknown>>(),
  expiresAt: time("expires_at"),
  createdAt: time("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ columns: [t.accountId, t.eventId] }),
  foreignKey({ name: "events_run", columns: [t.accountId, t.runId], foreignColumns: [flowRuns.accountId, flowRuns.id] }),
]);

export const instagramContainerStates = ["PUBLISHED", "FINISHED", "IN_PROGRESS", "EXPIRED", "ERROR"] as const;
export const posts = pgTable(
  "posts",
  {
    id: uuid().defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").references(() => workspaces.id),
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
    isTrialReel: boolean("is_trial_reel").notNull().default(false),
    status: text({ enum: statuses }).notNull(),
    scheduledAt: time("scheduled_at"),
    holdAfter: time("hold_after"),
    retryAt: time("retry_at"),
    retryCount: integer("retry_count").notNull().default(0),
    updatedAt: time("updated_at").defaultNow().notNull(),
    providerOptions: jsonb("provider_options").$type<{
      title?: string; privacyStatus?: "private" | "unlisted" | "public"; madeForKids?: boolean;
      subreddit?: string; flairId?: string; linkUrl?: string; altText?: string; altTexts?: string[];
    }>(),
    permalink: text("permalink"),
    remoteId: text("remote_id"),
    instagramContainerId: text("instagram_container_id"),
    instagramPublishStartedAt: time("instagram_publish_started_at"),
    instagramDispatchDisconnected: boolean("instagram_dispatch_disconnected").notNull().default(false),
    instagramContainerStatus: text("instagram_container_status", { enum: [...instagramContainerStates, "REJECTED"] }),
    instagramReconcileAt: time("instagram_reconcile_at"),
    commentId: text("comment_id"),
    replyStartedAt: time("reply_started_at"),
    publicReplyAfterDm: text("public_reply_after_dm"),
    // Preserve attribution when a rule is edited or deleted.
    sourceMediaId: text("source_media_id"),
    ruleId: uuid("rule_id"),
    runId: uuid("run_id"),
    nodeId: text("node_id"),
    automation: jsonb().$type<{
      flowVersionId?: string;
      enabledAt?: string;
      state?: "pending" | "bound" | "blocked";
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
    unique().on(t.runId, t.nodeId, t.kind),
    check("posts_trial_reel", sql`not ${t.isTrialReel} or (${t.channel} = 'instagram' and ${t.kind} = 'video')`),
    check("posts_run_target", sql`${t.runId} is null or (${t.accountId} is not null and ${t.nodeId} is not null)`),
    foreignKey({ name: "posts_run", columns: [t.accountId, t.runId], foreignColumns: [flowRuns.accountId, flowRuns.id] }),
    index("account_reply_starts").on(t.accountId, t.replyStartedAt).where(sql`${t.replyStartedAt} is not null`),
    index("posts_workspace").on(t.workspaceId, t.status, t.scheduledAt),
    index("due_posts").on(t.status, t.scheduledAt),
    index("due_r2_cleanup").on(t.r2CleanupAt).where(sql`${t.r2CleanupAt} is not null`),
    index("due_instagram_reconciliation").on(t.instagramReconcileAt).where(sql`${t.instagramReconcileAt} is not null`),
    index("posts_r2_media").using("gin", t.r2Media),
  ],
);
export const r2MediaDiscards = pgTable("r2_media_discards", {
  id: uuid().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  locationId: text("location_id").notNull(),
  deletedAt: time("deleted_at"),
});

export const instagramComments = pgTable(
  "instagram_comments",
  {
    workspaceId: uuid("workspace_id").references(() => workspaces.id),
    profileId: text("profile_id").notNull(),
    commentId: text("comment_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.commentId] })],
);
// Retain the creation key after deletion so a delayed retry cannot restore a rule.
export const ruleRequests = pgTable("rule_requests", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  requestId: uuid("request_id").primaryKey(),
  requestHash: text("request_hash").notNull(),
  ruleId: uuid("rule_id").defaultRandom().notNull(),
});
export type CommentTrigger =
  | { type: "keywords"; keywords: string[] }
  | { type: "any_comment" };

export const rules = pgTable("rules", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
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

export const mcpGrantScopes = ["read", "schedule", "schedule_with_replies", "schedule_and_manage_replies", "schedule_and_manage_social"] as const;
export const mcpOAuthGrants = pgTable("mcp_oauth_grants", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  userId: text("user_id").references(() => authUsers.id),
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

export const audienceAnswers = pgTable("audience_answers", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  participantId: text("participant_id").notNull(),
  field: text().notNull(),
  purpose: text().notNull(),
  // Responses awaiting a provider receipt remain isolated from accepted answers.
  pending: text().default("").notNull(),
  value: text().notNull(),
  createdAt: time("created_at").defaultNow().notNull(),
  expiresAt: time("expires_at").notNull(),
}, (t) => [
  primaryKey({ columns: [t.accountId, t.participantId, t.field, t.pending] }),
  index("answers_expiry").on(t.expiresAt),
]);

export const audienceSegments = pgTable("audience_segments", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  name: text().notNull(),
  field: text().notNull(),
  value: text(),
}, (t) => [unique().on(t.accountId, t.name)]);

// Mappings are immutable. Choosing a different destination requires fresh approval.
export const exportMappings = pgTable("export_mappings", {
  id: uuid().defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  kind: text({ enum: ["sheet", "webhook"] }).notNull(),
  target: text().notNull(),
  field: text().notNull(),
  column: text().notNull(),
  purpose: text().notNull(),
}, t => [unique().on(t.accountId, t.id)]);

export const formExports = pgTable("form_exports", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  accountId: uuid("account_id").notNull(),
  submissionId: uuid("submission_id").notNull(),
  mappingId: uuid("mapping_id").notNull(),
  digest: text().notNull(),
  status: text().notNull(),
  attempts: integer().notNull(),
  pending: text(),
  due: time("due"),
  createdAt: time("created_at").defaultNow().notNull(),
}, t => [
  primaryKey({ columns: [t.accountId, t.submissionId] }),
  foreignKey({ name: "export_mapping", columns: [t.accountId, t.mappingId], foreignColumns: [exportMappings.accountId, exportMappings.id] }),
  index("export_due").on(t.due).where(sql`${t.due} is not null`),
]);

export const socialReplyRules = pgTable("social_reply_rules", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  postId: uuid("post_id").primaryKey().references(() => posts.id, {onDelete:"cascade"}),
  accountId: uuid("account_id").notNull().references(() => accounts.id),
  keyword: text().notNull(),
  reply: text().notNull(),
  enabled: boolean().notNull().default(false),
  activatedAt: time("activated_at").notNull().defaultNow(),
  cursor: text(),
  nextPoll: time("next_poll").notNull().defaultNow(),
});
export const socialReplyEvents = pgTable("social_reply_events", {
  workspaceId: uuid("workspace_id").references(() => workspaces.id),
  postId: uuid("post_id").notNull().references(() => socialReplyRules.postId, {onDelete:"cascade"}),
  commentId: text("comment_id").notNull(),
  status: text().notNull(),
}, t => [primaryKey({columns:[t.postId,t.commentId]})]);
