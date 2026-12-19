import { bodyLength, libraryMedia } from "./batch";
import { socialFormats } from "./social/capabilities";
import { createHash } from "node:crypto";
import { z } from "zod";
import { eq, and, desc, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "./db";
import { reviewAttachment } from "./flow-attachment";
import { plannerPost, postPage } from "./planner";
import { posts, r2MediaDiscards, rules, ruleRequests, type Post } from "./schema";
import { carouselLimit, channels, postKinds, postLimit, publicReplyLimit, statuses } from "./channels";
import { requireAccount, requireWorkspaceAccount, verifyInstagramMedia } from "./accounts";
import { workspaceCondition, type WorkspaceContext } from "./workspace";
import { InputError } from "./security";
import { ruleKeyword } from "./comment-trigger";
import { checkReelCover, serveMedia } from "./media";
import { inspectR2Upload, prepareR2Upload, r2UploadInput, readR2Upload, verifyR2Upload } from "./r2-media";
import { lockR2Media } from "./r2-recovery";
import { wake } from "./queue";
import { holdDeadline, missedScheduleReason } from "./missed-schedules";

export const byId = z.object({ id: z.uuid() });
export const reviewed = byId.extend({ revision: z.int().positive() });
const revision = reviewed.shape.revision.optional().describe("Required with id. Use the revision you reviewed.");
function editTarget(id: string | undefined, revision: number | undefined, source: string) {
  if (!id && !revision) return;
  if (!id || !revision) throw new InputError("Use both id and revision from " + source + " to edit.");
  return { id, revision, nextRevision: revision + 1 };
}
const keyword = z.string().trim().min(1).max(100);
const commentTrigger = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("keywords"),
    keywords: z.array(keyword.refine((value) => value !== "*", "Choose any_comment for all comments.")).min(1).max(20),
  }),
  z.strictObject({ type: z.literal("any_comment") }),
]);
const messages = {
  keyword: keyword.optional(),
  reply: z.string().trim().min(1).max(1000).optional(),
  dm: z.string().trim().min(1).max(1000).optional(),
};
const publicRepliesInput = z.array(messages.reply.unwrap()).max(publicReplyLimit).optional();
function checkMessages(
  { reply, publicReplies, dm }: { reply?: string; publicReplies?: string[]; dm?: string },
  enabled: boolean,
) {
  if (reply && publicReplies !== undefined) throw new InputError("Provide either reply or publicReplies.");
  if (!reply && !publicReplies?.length && !dm) throw new InputError("Write a public reply or a private message.");
  if (enabled && (!process.env.INSTAGRAM_APP_SECRET || !process.env.INSTAGRAM_VERIFY_TOKEN))
    throw new InputError("Set up Instagram webhooks before enabling this rule.");
}

const mediaLink = z.url({ protocol: /^https?$/ }).max(4096);
const mediaToken = z.string().min(1).max(2048);
export async function prepareInstagramUpload(input: z.infer<typeof r2UploadInput> & { accountId: string }) {
  await requireAccount(input.accountId, "instagram", db);
  return prepareR2Upload(input);
}
export const inspectMediaUploadInput = z.strictObject({
  accountId: z.uuid().toLowerCase(),
  mediaUploadToken: mediaToken,
});
export async function inspectInstagramUpload({ accountId, mediaUploadToken }: z.infer<typeof inspectMediaUploadInput>) {
  const upload = readR2Upload(mediaUploadToken, accountId);
  await requireAccount(accountId, "instagram", db, { allowInactive: true });
  return inspectR2Upload(upload);
}
function uploadError(error: unknown, carousel: boolean, index: number): never {
  if (carousel && error instanceof InputError)
    throw new InputError(`Slide ${index + 1}. ${error.message}`);
  throw error;
}
export const postInput = z.object({
  revision,
  id: z.uuid().optional().describe("Existing draft, scheduled or held post to edit. Omit to create."),
  requestId: z
    .uuid()
    .toLowerCase()
    .optional()
    .describe("Required for new deliveries. Reuse only for identical retries. Omit on edits."),
  accountId: z.uuid().toLowerCase().optional(),
  channel: z.enum(channels).optional(),
  body: z.string().trim().max(300000).optional(),
  kind: z.enum(postKinds).optional(),
  automation: z.strictObject({
    ...messages,
    enabled: z.literal(true),
    trigger: commentTrigger.optional(),
    publicReplies: publicRepliesInput,
  }).or(z.strictObject({ enabled: z.literal(true), flowVersionId: z.uuid().toLowerCase() })).nullable().optional(),
  providerOptions: z.strictObject({
    title: z.string().trim().min(1).max(300).optional(),
    privacyStatus: z.enum(["private", "unlisted", "public"]).optional(),
    madeForKids: z.boolean().optional(),
    subreddit: z.string().regex(/^[A-Za-z0-9_]{1,21}$/).optional(),
    flairId: z.string().trim().min(1).max(100).optional(),
    linkUrl: z.url({ protocol: /^https?$/ }).max(2048).optional(),
    altText: z.string().max(2000).optional(),
    altTexts: z.array(z.string().max(2000)).max(carouselLimit).optional(),
  }).nullable().optional(),
  mediaUrl: mediaLink.nullable().optional(),
  coverUrl: mediaLink.nullable().optional()
    .describe("Instagram Reel only. Public HTTPS JPEG cover. Pass null to remove any cover, or omit both cover fields to keep it."),
  coverUploadToken: mediaToken.optional()
    .describe("Instagram Reel only. Completed JPEG upload token for the cover. Omit coverUrl."),
  mediaUploadToken: mediaToken.optional()
    .describe("For one Instagram JPEG or video, pass its completed R2 upload token. Omit mediaUrl."),
  mediaUploadTokens: z.array(mediaToken).min(1).max(carouselLimit).optional()
    .describe("For an Instagram carousel, pass all completed R2 upload tokens in slide order. Omit mediaUrls."),
  mediaUrls: z.array(mediaLink).max(carouselLimit).optional()
    .describe("Carousel only. Ordered public HTTPS JPEG image URLs. At least two for delivery."),
  isAiGenerated: z.boolean().optional().describe("Set true to add Instagram’s AI info label."),
  isTrialReel: z.boolean().optional().describe("Instagram Reel only. Show to non-followers first; share to everyone manually in Instagram. Omit on edits to keep the previous setting."),
  action: z.enum(["draft", "schedule", "publish"]).optional(),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});
const foundationChannels: readonly string[] = ["instagram", "threads", "linkedin"];

async function savePostScoped(
  input: z.infer<typeof postInput>,
  expectedAccountId: string | undefined,
  canAttach: boolean,
  workspace: WorkspaceContext | null,
) {
  const parsed = postInput.parse(input);
  const { id, revision, requestId, mediaUploadToken, mediaUploadTokens, coverUploadToken } = parsed;
  const edit = editTarget(id, revision, "list_posts");
  if (edit && requestId) throw new InputError("Omit requestId when editing a post.");
  if (edit && expectedAccountId && parsed.accountId !== expectedAccountId)
    throw new InputError("Specify the existing account to edit this post.");
  const target = edit && and(
    eq(posts.id, edit.id), eq(posts.revision, edit.revision),
    expectedAccountId ? eq(posts.accountId, expectedAccountId) : undefined,
    workspace ? workspaceCondition(posts.workspaceId, workspace) : undefined,
    inArray(posts.status, ["draft", "scheduled", "held"]), inArray(posts.kind, postKinds),
  );
  const [previous] = target ? await db.select().from(posts).where(target) : [];
  if (edit && !previous) throw new InputError("Post changed or already queued. Refresh the list.");
  if (previous?.status === "held" && (parsed.action !== "schedule" || !parsed.scheduledAt))
    throw new InputError(missedScheduleReason);
  const accountId = parsed.accountId ?? previous?.accountId ?? undefined;
  const channel = parsed.channel ?? previous?.channel;
  const body = parsed.body ?? previous?.body ?? "";
  const kind = parsed.kind ?? previous?.kind;
  const action = parsed.action ?? (previous && (previous.status === "draft" ? "draft" : "schedule"));
  if (!channel || !kind || !action || (!body && channel !== "youtube" && channel !== "reddit" && !((channel === "x" || channel === "bluesky") && kind !== "text")))
    throw new InputError("Provide a channel, post content, media kind and action.");
  if (workspace && !foundationChannels.includes(channel))
    throw new InputError("This channel is not available in this workspace yet.");
  const draft = action === "draft";
  const scheduledAt = parsed.scheduledAt ?? (action === "schedule" ? previous?.scheduledAt?.toISOString() : undefined);
  const sameAccount = !!previous && (previous.accountId ?? undefined) === accountId && previous.channel === channel;
  const providerOptions = parsed.providerOptions === undefined && sameAccount
    ? previous.providerOptions : parsed.providerOptions ?? null;
  const optionKeys: Record<string, string[]> = {
    youtube: ["title", "privacyStatus", "madeForKids"],
    reddit: ["title", "subreddit", "flairId", "linkUrl"],
    bluesky: ["altText", "altTexts"], x: ["altText", "altTexts"],
  };
  if (providerOptions && Object.keys(providerOptions).some(key => !optionKeys[channel]?.includes(key)))
    throw new InputError("Choose post options supported by this channel.");
  if (!draft && String(channel) === "youtube" && (kind !== "video" || !providerOptions?.title ||
    providerOptions.title.length > 100 || !providerOptions.privacyStatus || providerOptions.madeForKids === undefined))
    throw new InputError("YouTube needs a video, title up to 100 characters, visibility and audience.");
  if (!draft && String(channel) === "reddit" && (!providerOptions?.title || !providerOptions.subreddit))
    throw new InputError("Choose a subreddit and supply a Reddit post title.");
  const allowedFormats = socialFormats(channel);
  if (!draft && allowedFormats && !allowedFormats.some(value => value === kind))
    throw new InputError("Unsupported post format for this channel.");
  const sameMedia = sameAccount && previous.kind === kind;
  const isAiGenerated = parsed.isAiGenerated ?? (sameAccount && channel === "instagram" && kind !== "text" && previous.isAiGenerated);
  const isTrialReel = parsed.isTrialReel ?? previous?.isTrialReel ?? false;
  if (isTrialReel && (channel !== "instagram" || kind !== "video"))
    throw new InputError("Trial mode is only available for Instagram Reels. Turn it off before changing the post type.");
  const automation: Post["automation"] | undefined = parsed.automation === undefined && sameAccount
    ? previous.automation : parsed.automation;
  if (workspace && automation)
    throw new InputError("Automation and flows are not available in this workspace yet.");
  if (previous?.automation?.flowVersionId && !sameAccount && parsed.automation === undefined)
    throw new InputError("Review a flow for the new account or clear automation explicitly.");
  if (automation?.flowVersionId && !canAttach && !draft && previous?.status !== "scheduled")
    throw new InputError("Rescheduling an attached flow requires comment reply approval.");
  const tokens = mediaUploadTokens ?? (mediaUploadToken ? [mediaUploadToken] : []);
  const keepMedia = sameMedia && parsed.mediaUrl === undefined && parsed.mediaUrls === undefined && !tokens.length;
  const mediaUrl = keepMedia ? previous.mediaUrl ?? undefined : parsed.mediaUrl ?? undefined;
  const mediaUrls = keepMedia ? previous.mediaUrls ?? undefined : parsed.mediaUrls;
  const keepCover = sameMedia && parsed.coverUrl === undefined && !coverUploadToken;
  const coverUrl = keepCover ? previous.coverUrl : parsed.coverUrl ?? null;
  if ((coverUrl || coverUploadToken) && (channel !== "instagram" || kind !== "video"))
    throw new InputError("A cover image is only available for an Instagram Reel.");
  if (coverUploadToken && (!accountId || parsed.coverUrl !== undefined))
    throw new InputError("For a private cover, choose an Instagram account and omit coverUrl.");
  if (tokens.length && (channel !== "instagram" || !accountId || mediaUrl || mediaUrls ||
    (mediaUploadTokens ? kind !== "carousel" || mediaUploadToken : kind !== "image" && kind !== "video")))
    throw new InputError("Use one upload token for an Instagram photo or Reel, or ordered upload tokens for a carousel, without media URLs.");
  const uploads = accountId ? tokens.map((token, index) => {
    try {
      return readR2Upload(token, accountId);
    } catch (error) {
      uploadError(error, kind === "carousel", index);
    }
  }) : [];
  const retained = previous?.r2Media?.filter(({ role }) => role === "cover" ? keepCover : keepMedia) ?? [];
  const assets: NonNullable<Post["r2Media"]> = uploads.map(({ id, contentType, locationId }) => ({
    id, locationId, kind: contentType === "image/jpeg" ? "image" : "video",
  }));
  if (kind !== "carousel" && assets.some((media) => media.kind !== kind))
    throw new InputError("Use a JPEG upload for an image or a video upload for a Reel.");
  assets.push(...retained);
  if (coverUploadToken && accountId) {
    const cover = readR2Upload(coverUploadToken, accountId);
    if (cover.contentType !== "image/jpeg") throw new InputError("Upload a JPEG for the Reel cover.");
    uploads.push(cover);
    assets.push({ id: cover.id, locationId: cover.locationId, kind: "image", role: "cover" });
  }
  const mediaIds = uploads.map((media) => media.id);
  if (new Set(mediaIds).size !== mediaIds.length)
    throw new InputError("Upload a separate copy for each carousel slide.");
  if (automation && (channel !== "instagram" || (draft && parsed.automation && !automation.flowVersionId)))
    throw new InputError("Only scheduled or immediate Instagram posts can enable replies.");
  if (kind === "carousel") {
    if ((channel !== "instagram" && channel !== "bluesky" && channel !== "x") || mediaUrl)
      throw new InputError("Use mediaUrls for Instagram, Bluesky or X carousels.");
    if (channel !== "instagram" && (mediaUrls?.length ?? 0) > 4) throw new InputError("Use up to four images.");
    if (!draft && (mediaUrls?.length ?? assets.length) < 2)
      throw new InputError("Add at least two slides to the carousel.");
  } else if (mediaUrls !== undefined) {
    throw new InputError("Use mediaUrls only for a carousel.");
  }
  if (isAiGenerated && (channel !== "instagram" || kind === "text"))
    throw new InputError("The AI info label applies to Instagram media posts.");
  const urls = mediaUrl ? [mediaUrl] : mediaUrls ?? [];
  for (const url of coverUrl ? [...urls, coverUrl] : urls) {
    if (!draft && allowedFormats) {
      if (!libraryMedia(url, process.env.APP_URL, channel, kind)) throw new InputError("Choose media from the Postdock library in a supported format.");
      continue;
    }
    if (url.startsWith("https://")) continue;
    const base = process.env.APP_URL;
    if (!draft || !base || !url.startsWith(base + "/api/media/"))
      throw new InputError("Use a public HTTPS media URL for delivery.");
  }
  if (!draft && !accountId) throw new InputError("Choose a connected account.");
  if (!id && !draft && !requestId)
    throw new InputError("Provide a fresh requestId UUID for a new delivery.");
  if ((kind === "text" && mediaUrl) || (!draft && !mediaUrl && !assets.some(({ role }) => role !== "cover") &&
    (kind === "image" || kind === "video")))
    throw new InputError("Provide an HTTPS media URL for images and videos only.");
  if (channel === "instagram" && kind === "text" && !draft)
    throw new InputError("Instagram needs an image, Reel or carousel.");
  if (channel === "linkedin" && kind !== "text")
    throw new InputError("LinkedIn supports text posts here.");
  const limit = postLimit(channel, kind);
  if (bodyLength(channel, body) > limit) throw new InputError("Shorten this post to " + limit + " characters.");
  if (action !== "schedule" && scheduledAt)
    throw new InputError("Only scheduled posts take a date.");
  const time = scheduledAt ? new Date(scheduledAt) : new Date();
  const instagramSchedule = channel === "instagram" && action === "schedule";
  const data = {
    accountId: accountId ?? null,
    channel,
    body,
    kind,
    providerOptions,
    mediaUrl: mediaUrl ?? null,
    coverUrl,
    mediaUrls: mediaUrls ?? null,
    isAiGenerated,
    isTrialReel,
    automation: automation ?? null,
    status: draft ? ("draft" as const) : ("scheduled" as const),
    scheduledAt: draft ? null : time,
    holdAfter: instagramSchedule ? holdDeadline(time) : null,
    retryAt: null,
    retryCount: 0,
    error: null,
    updatedAt: new Date(),
  };
  // Edits and queue transitions change the row, but a retry must match the original request.
  const original = [action, accountId, channel, kind, body, mediaUrl, scheduledAt && +time];
  if (providerOptions) original.push(JSON.stringify(providerOptions));
  if (automation) original.push(JSON.stringify(automation));
  if (kind === "carousel" || isAiGenerated) original.push(JSON.stringify({ mediaUrls, isAiGenerated }));
  if (mediaIds.length) original.push(JSON.stringify(mediaIds));
  if (coverUrl) original.push(JSON.stringify({ coverUrl }));
  if (isTrialReel) original.push(JSON.stringify({ isTrialReel }));
  const requestHash =
    requestId ? createHash("sha256").update(JSON.stringify(original)).digest("hex") : null;
  async function existingRequest() {
    if (!requestId) return;
    const [existing] = await db.select().from(posts).where(and(
      eq(posts.requestId, requestId),
      workspace ? workspaceCondition(posts.workspaceId, workspace) : undefined,
    ));
    if (existing && existing.requestHash !== requestHash)
      throw new InputError(
        "This request ID belongs to a different post. Check the original before retrying.",
      );
    if (existing?.status === "scheduled") wake();
    return existing;
  }
  const existing = await existingRequest();
  if (existing) return existing;
  if (!draft && allowedFormats) {
    for (const url of urls) {
      const id = new URL(url).pathname.slice("/api/media/".length);
      const file = await serveMedia(new Request(url, { method: "HEAD" }), id);
      if (!file.ok) throw new InputError("Choose an available Postdock library upload.");
      const size = Number(file.headers.get("content-length"));
      if (channel === "bluesky" && size > 1_000_000) throw new InputError("Choose Bluesky images up to 1 MB each.");
      if (channel === "x" && kind !== "video" && size > 5_000_000) throw new InputError("Choose X images up to 5 MB each.");
    }
    if (channel === "bluesky" && Buffer.byteLength(body) > 3000) throw new InputError("Shorten Bluesky text to 3000 UTF-8 bytes.");
    if (providerOptions?.altTexts && (kind !== "carousel" || providerOptions.altTexts.length !== urls.length))
      throw new InputError("Supply one alt text entry per carousel image.");
    if (providerOptions?.altText && kind !== "image") throw new InputError("Attach alt text to a single image.");
  }
  if (coverUrl) await checkReelCover(coverUrl);
  if (automation && !automation.flowVersionId) {
    ruleKeyword(automation.keyword, automation.trigger);
    checkMessages(automation, true);
  }
  if (action === "schedule" && (!scheduledAt || time.getTime() <= Date.now()))
    throw new InputError(previous?.status === "held" ? missedScheduleReason : "Choose a future time with a timezone.");
  for (const [index, upload] of uploads.entries()) {
    try {
      await verifyR2Upload(upload);
    } catch (error) {
      uploadError(error, kind === "carousel", index);
    }
  }
  const [post] = await db.transaction(async (tx) => {
    if (accountId) {
      if (workspace) await requireWorkspaceAccount(workspace, accountId, channel, tx);
      else await requireAccount(accountId, channel, tx);
    }
    if (automation?.flowVersionId) {
      if (!accountId) throw new InputError("Select an Instagram account.");
      data.automation = await reviewAttachment(tx, accountId, automation.flowVersionId);
      if (!parsed.automation && automation.enabledAt !== data.automation.enabledAt)
        throw new InputError("Review and attach this flow again. Its activation changed.");
    }
    const r2Media = assets.length ? assets : null;
    const retainedExpiry = retained.length ? previous?.r2UploadExpiresAt : null;
    const r2UploadExpiresAt = uploads.length
      ? new Date(Math.max(retainedExpiry?.getTime() ?? 0, ...uploads.map((upload) => +upload.expiresAt)))
      : retainedExpiry;
    if (mediaIds.length) {
      await lockR2Media(tx, mediaIds);
      const [discarded] = await tx.select({ id: r2MediaDiscards.id }).from(r2MediaDiscards)
        .where(and(
          inArray(r2MediaDiscards.id, mediaIds),
          workspace ? workspaceCondition(r2MediaDiscards.workspaceId, workspace) : undefined,
        )).limit(1);
      if (discarded) throw new InputError("This upload was discarded. Request a new upload.");
      const [attached] = await tx.select({ id: posts.id, requestId: posts.requestId }).from(posts)
        .where(and(
          id ? ne(posts.id, id) : undefined,
          workspace ? workspaceCondition(posts.workspaceId, workspace) : undefined,
          or(...mediaIds.map((mediaId) =>
            sql`${posts.r2Media} @> ${JSON.stringify([{ id: mediaId }])}::jsonb`,
          )),
        )).limit(1);
      if (attached) {
        if (requestId && attached.requestId === requestId) return [];
        throw new InputError("This upload is already attached to a post. Upload a separate copy for another post.");
      }
    }
    if (instagramSchedule) {
      if (target) {
        const [locked] = await tx.select({ id: posts.id }).from(posts).where(target).for("update");
        if (!locked) return [];
      }
      // Account, media and existing post locks can take longer than the requested lead time.
      if (time.getTime() <= Date.now()) {
        // A concurrent creation may already have saved this request before its deadline.
        if (requestId) return [];
        throw new InputError("Choose a new future time with a timezone.");
      }
    }
    const changes = { ...data, r2Media, r2UploadExpiresAt };
    return edit
      ? tx
          .update(posts)
          .set({ ...changes, revision: edit.nextRevision })
          .where(target)
          .returning()
      : tx
          .insert(posts)
          .values({
            ...changes,
            ...(workspace ? { workspaceId: workspace.id } : {}),
            requestId,
            requestHash,
          })
          .onConflictDoNothing()
          .returning();
  }).finally(() => {
    // Postgres may have committed even if its acknowledgement never reached us.
    if (!draft) wake();
  });
  if (!post) {
    const existing = await existingRequest();
    if (existing) return existing;
    if (requestId && instagramSchedule && time.getTime() <= Date.now())
      throw new InputError("Choose a new future time with a timezone.");
    throw new InputError("Post changed or already queued. Refresh the list.");
  }
  return post;
}

export async function savePost(input: z.infer<typeof postInput>, expectedAccountId?: string, canAttach = true) {
  return savePostScoped(input, expectedAccountId, canAttach, null);
}

/**
 * Workspace-scoped variant for the foundation channels (Instagram, Threads, LinkedIn).
 * Automation and flow attachments are rejected because those modules are not yet workspace-scoped.
 */
export async function saveWorkspacePost(workspace: WorkspaceContext, input: z.infer<typeof postInput>) {
  return savePostScoped(input, undefined, true, workspace);
}
export const filters = z.object({
  accountId: z.uuid().optional(),
  status: z.enum(statuses).optional(),
  offset: z.number().int().nonnegative().default(0),
});
export function listPosts(input: z.input<typeof filters> = {}) {
  const { accountId, status, offset } = filters.parse(input);
  return postPage(
    db,
    and(
      plannerPost,
      accountId ? eq(posts.accountId, accountId) : undefined,
      status ? eq(posts.status, status) : undefined,
    ),
    desc(posts.updatedAt),
    offset,
  );
}

export function listWorkspacePosts(workspace: WorkspaceContext, input: z.input<typeof filters> = {}) {
  const { accountId, status, offset } = filters.parse(input);
  return postPage(
    db,
    and(
      plannerPost,
      workspaceCondition(posts.workspaceId, workspace),
      accountId ? eq(posts.accountId, accountId) : undefined,
      status ? eq(posts.status, status) : undefined,
    ),
    desc(posts.updatedAt),
    offset,
  );
}
export async function cancelPost({ id, revision }: z.infer<typeof reviewed>, expectedAccountId?: string) {
  const [post] = await db
    .update(posts)
    .set({
      status: "cancelled", updatedAt: new Date(), retryAt: null, holdAfter: null, error: null,
      r2MediaRecoverable: sql`case when ${posts.channel} = 'instagram' and ${posts.r2Media} is not null
        and ${posts.remoteId} is null and ${posts.instagramPublishStartedAt} is null then true
        else ${posts.r2MediaRecoverable} end`,
    })
    .where(and(
      plannerPost, eq(posts.id, id), eq(posts.revision, revision), inArray(posts.status, ["draft", "scheduled", "held"]),
      expectedAccountId ? and(eq(posts.accountId, expectedAccountId), inArray(posts.kind, postKinds)) : undefined,
    ))
    .returning();
  if (!post) throw new InputError("Post changed or already sent. Refresh the list before cancelling.");
  return post;
}

export async function cancelWorkspacePost(
  workspace: WorkspaceContext,
  { id, revision }: z.infer<typeof reviewed>,
) {
  const [post] = await db
    .update(posts)
    .set({
      status: "cancelled", updatedAt: new Date(), retryAt: null, holdAfter: null, error: null,
      r2MediaRecoverable: sql`case when ${posts.channel} = 'instagram' and ${posts.r2Media} is not null
        and ${posts.remoteId} is null and ${posts.instagramPublishStartedAt} is null then true
        else ${posts.r2MediaRecoverable} end`,
    })
    .where(and(
      plannerPost, eq(posts.id, id), eq(posts.revision, revision),
      inArray(posts.status, ["draft", "scheduled", "held"]),
      workspaceCondition(posts.workspaceId, workspace),
    ))
    .returning();
  if (!post) throw new InputError("Post changed or already sent. Refresh the list before cancelling.");
  return post;
}
const instagramMediaId = z.string().regex(/^\d+$/).max(50);
export const ruleInput = z.strictObject({
  revision,
  id: z.uuid().optional(),
  requestId: z.uuid().toLowerCase().optional().describe("Fresh UUID on creation. Reuse for identical retries. Omit on edits."),
  accountId: z.uuid().toLowerCase(),
  ...messages,
  trigger: commentTrigger.optional(),
  publicReplies: publicRepliesInput,
  mediaId: instagramMediaId.optional(),
  profileWide: z.boolean().optional().describe("Set true to target all posts and Reels. Omit mediaId."),
  enabled: z.boolean(),
});
async function saveRuleScoped(
  input: z.infer<typeof ruleInput>,
  { publishedPost = false }: { publishedPost?: boolean },
  workspace: WorkspaceContext | null,
) {
  const { id, revision, requestId, accountId, keyword, trigger, mediaId, profileWide, reply, publicReplies, dm, enabled } =
    ruleInput.parse(input);
  const edit = editTarget(id, revision, "list_rules");
  if (publishedPost && !mediaId) throw new InputError("Choose a published Instagram post.");
  if (mediaId && profileWide) throw new InputError("Choose either mediaId or profileWide.");
  if (enabled && !mediaId && !profileWide)
    throw new InputError("Provide a mediaId or set profileWide to true for all posts and Reels.");
  checkMessages({ reply, publicReplies, dm }, enabled);
  const scope = workspace ? workspaceCondition(rules.workspaceId, workspace) : undefined;
  const requestScope = workspace ? workspaceCondition(ruleRequests.workspaceId, workspace) : undefined;
  const data = {
    accountId,
    keyword: ruleKeyword(keyword, trigger),
    mediaId: mediaId ?? null,
    reply: reply ?? null,
    dm: dm ?? null,
    enabled,
    ...(trigger && { trigger }),
    ...(publicReplies !== undefined && { publicReplies }),
  };
  const [rule] = await db.transaction(async (tx) => {
    const target = publishedPost && mediaId
      ? and(eq(rules.accountId, accountId), eq(rules.mediaId, mediaId), scope)
      : undefined;
    const checkAccount = (allowInactive = false) =>
      workspace
        ? requireWorkspaceAccount(workspace, accountId, "instagram", tx, { allowInactive })
        : requireAccount(accountId, "instagram", tx, { allowInactive });
    if (edit) {
      if (requestId) throw new InputError("Omit requestId when editing a rule.");
      await checkAccount(!enabled);
      return tx
        .update(rules)
        .set({
          ...data,
          trigger: trigger ?? null,
          reply: publishedPost && publicReplies === undefined ? undefined : data.reply,
          publicReplies: publishedPost ? publicReplies : publicReplies ?? null,
          revision: edit.nextRevision,
        })
        .where(and(eq(rules.id, edit.id), eq(rules.revision, edit.revision), target, scope))
        .returning();
    }
    if (!requestId) throw new InputError("Provide a fresh requestId UUID for a new rule.");
    const requestHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const [created] = await tx.insert(ruleRequests)
      .values({ requestId, requestHash, ...(workspace ? { workspaceId: workspace.id } : {}) })
      .onConflictDoNothing().returning();
    if (!created) {
      const [original] = await tx.select().from(ruleRequests)
        .where(and(eq(ruleRequests.requestId, requestId), requestScope));
      if (original?.requestHash !== requestHash)
        throw new InputError("This request ID belongs to a different rule. Check list_rules.");
      return tx.select().from(rules).where(and(eq(rules.id, original.ruleId), target, scope));
    }
    await checkAccount();
    if (target) {
      // Serialize creations for the same post even when they use different request IDs.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${accountId + ":" + mediaId}, 0))`);
      const [existing] = await tx.select({ id: rules.id }).from(rules).where(target).limit(1);
      if (existing)
        throw new InputError("A rule already exists for this post. Review list_rules and supply its id and revision.");
    }
    return tx.insert(rules)
      .values({ ...data, id: created.ruleId, ...(workspace ? { workspaceId: workspace.id } : {}) })
      .returning();
  });
  if (!rule) throw new InputError("Rule changed or no longer exists. Refresh the list.");
  return rule;
}

export async function saveRule(
  input: z.infer<typeof ruleInput>,
  options: { publishedPost?: boolean } = {},
) {
  return saveRuleScoped(input, options, null);
}

/** Workspace-scoped Instagram rule variant; all rule and request lookups stay inside the workspace. */
export async function saveWorkspaceRule(workspace: WorkspaceContext, input: z.infer<typeof ruleInput>) {
  return saveRuleScoped(input, {}, workspace);
}
export const commentDmInput = ruleInput.pick({
  id: true, revision: true, accountId: true, requestId: true, keyword: true, trigger: true,
  enabled: true, publicReplies: true,
}).extend({
  postId: z.union([instagramMediaId, z.uuid().toLowerCase()]),
  dm: messages.dm.unwrap(),
});
export async function setInstagramCommentDm(input: z.infer<typeof commentDmInput>) {
  const { postId, ...rule } = commentDmInput.parse(input);
  ruleKeyword(rule.keyword, rule.trigger);
  let mediaId = postId;
  let permalink: string | undefined;
  if (instagramMediaId.safeParse(postId).success) {
    if (rule.enabled || !rule.id) permalink = await verifyInstagramMedia(rule.accountId, postId);
  } else {
    const [post] = await db.select({ remoteId: posts.remoteId }).from(posts).where(and(
      eq(posts.id, postId), eq(posts.accountId, rule.accountId), eq(posts.channel, "instagram"),
      eq(posts.status, "published"), inArray(posts.kind, postKinds),
    ));
    const receipt = instagramMediaId.safeParse(post?.remoteId);
    if (!receipt.success)
      throw new InputError("Choose a published Instagram post from this account with a provider receipt.");
    mediaId = receipt.data;
  }
  const saved = await saveRule({ ...rule, mediaId }, { publishedPost: true });
  return { ...saved, permalink };
}
export function listRules() {
  return db.select().from(rules).orderBy(desc(rules.createdAt));
}

export function listWorkspaceRules(workspace: WorkspaceContext) {
  return db.select().from(rules)
    .where(workspaceCondition(rules.workspaceId, workspace))
    .orderBy(desc(rules.createdAt));
}
export { matchRule } from "./flow";
export async function deleteRule({ id, revision }: z.infer<typeof reviewed>) {
  const [rule] = await db.delete(rules)
    .where(and(eq(rules.id, id), eq(rules.revision, revision)))
    .returning();
  if (!rule) throw new InputError("Rule changed or no longer exists. Refresh the list.");
  return rule;
}

export async function deleteWorkspaceRule(
  workspace: WorkspaceContext,
  { id, revision }: z.infer<typeof reviewed>,
) {
  const [rule] = await db.delete(rules)
    .where(and(
      eq(rules.id, id), eq(rules.revision, revision),
      workspaceCondition(rules.workspaceId, workspace),
    ))
    .returning();
  if (!rule) throw new InputError("Rule changed or no longer exists. Refresh the list.");
  return rule;
}
export function explain(e: unknown) {
  if (e instanceof InputError) return e.message;
  if (e instanceof z.ZodError) {
    const issue = e.issues[0];
    return issue.path.join(".") + " — " + issue.message;
  }
  return "Request failed. Check server configuration and refresh before retrying.";
}
