import { createHash } from "node:crypto";
import { z } from "zod";
import { eq, and, desc, inArray } from "drizzle-orm";
import { db } from "./db";
import { postPage } from "./planner";
import { posts, rules, ruleRequests, type Rule } from "./schema";
import { carouselLimit, channels, postKinds, postLimit, statuses } from "./channels";
import { requireAccount } from "./accounts";
import { InputError } from "./security";
import { wake } from "./queue";

export const byId = z.object({ id: z.uuid() });
export const reviewed = byId.extend({ revision: z.int().positive() });
const revision = reviewed.shape.revision.optional().describe("Required with id. Use the revision you reviewed.");
function editTarget(id: string | undefined, revision: number | undefined, source: string) {
  if (!id && !revision) return;
  if (!id || !revision) throw new InputError("Use both id and revision from " + source + " to edit.");
  return { id, revision, nextRevision: revision + 1 };
}
const messages = {
  keyword: z.string().trim().min(1).max(100),
  reply: z.string().trim().min(1).max(1000).optional(),
  dm: z.string().trim().min(1).max(1000).optional(),
};
function checkMessages({ reply, dm }: { reply?: string; dm?: string }, enabled: boolean) {
  if (!reply && !dm) throw new InputError("Write a public reply or a private message.");
  if (enabled && (!process.env.INSTAGRAM_APP_SECRET || !process.env.INSTAGRAM_VERIFY_TOKEN))
    throw new InputError("Set up Instagram webhooks before enabling this rule.");
}

const mediaLink = z.url({ protocol: /^https?$/ }).max(4096);
export const postInput = z.object({
  revision,
  id: z.uuid().optional().describe("Existing draft or scheduled post to replace. Omit to create."),
  requestId: z
    .uuid()
    .toLowerCase()
    .optional()
    .describe("Required for new deliveries. Reuse only for identical retries. Omit on edits."),
  accountId: z.uuid().toLowerCase().optional(),
  channel: z.enum(channels),
  body: z.string().trim().min(1).max(4096),
  kind: z.enum(postKinds),
  automation: z.strictObject({ ...messages, enabled: z.literal(true) }).optional(),
  mediaUrl: mediaLink.optional(),
  mediaUrls: z.array(mediaLink).max(carouselLimit).optional()
    .describe("Carousel only. Ordered public HTTPS JPEG image URLs. At least two for delivery."),
  isAiGenerated: z.boolean().optional().describe("Set true to add Instagram’s AI info label."),
  action: z.enum(["draft", "schedule", "publish"]),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});
export async function savePost(input: z.infer<typeof postInput>) {
  const {
    id, revision, requestId, accountId, channel, body, kind, mediaUrl, mediaUrls,
    isAiGenerated = false, action, scheduledAt, automation,
  } = postInput.parse(input);
  const edit = editTarget(id, revision, "list_posts");
  if (id && requestId) throw new InputError("Omit requestId when editing a post.");
  const draft = action === "draft";
  if (automation && (draft || channel !== "instagram"))
    throw new InputError("Only scheduled or immediate Instagram posts can enable replies.");
  if (kind === "carousel") {
    if (channel !== "instagram" || mediaUrl)
      throw new InputError("Use mediaUrls for Instagram carousels.");
    if (!draft && (mediaUrls?.length ?? 0) < 2)
      throw new InputError("Add at least two JPEG images to the carousel.");
  } else if (mediaUrls !== undefined) {
    throw new InputError("Use mediaUrls only for a carousel.");
  }
  if (isAiGenerated && (channel !== "instagram" || kind === "text"))
    throw new InputError("The AI info label applies to Instagram media posts.");
  for (const url of mediaUrl ? [mediaUrl] : mediaUrls ?? []) {
    if (url.startsWith("https://")) continue;
    const base = process.env.APP_URL;
    if (!draft || !base || !url.startsWith(base + "/api/media/"))
      throw new InputError("Use a public HTTPS media URL for delivery.");
  }
  if (!draft && !accountId) throw new InputError("Choose a connected account.");
  if (!id && !draft && !requestId)
    throw new InputError("Provide a fresh requestId UUID for a new delivery.");
  if ((kind === "text" && mediaUrl) || ((kind === "image" || kind === "video") && !mediaUrl && !draft))
    throw new InputError("Provide an HTTPS media URL for images and videos only.");
  if (channel === "instagram" && kind === "text" && !draft)
    throw new InputError("Instagram needs an image, Reel or carousel.");
  if (channel === "linkedin" && kind !== "text")
    throw new InputError("LinkedIn supports text posts here.");
  const limit = postLimit(channel, kind);
  if (body.length > limit) throw new InputError("Shorten this post to " + limit + " characters.");
  if (action !== "schedule" && scheduledAt)
    throw new InputError("Only scheduled posts take a date.");
  const time = scheduledAt ? new Date(scheduledAt) : new Date();
  const data = {
    accountId: accountId ?? null,
    channel,
    body,
    kind,
    mediaUrl: mediaUrl ?? null,
    mediaUrls: mediaUrls ?? null,
    isAiGenerated,
    automation: automation ?? null,
    status: draft ? ("draft" as const) : ("scheduled" as const),
    scheduledAt: draft ? null : time,
    retryAt: null,
    retryCount: 0,
    error: null,
    updatedAt: new Date(),
  };
  // Edits and queue transitions change the row, but a retry must match the original request.
  const original = [action, accountId, channel, kind, body, mediaUrl, scheduledAt && +time];
  if (automation) original.push(JSON.stringify(automation));
  if (kind === "carousel" || isAiGenerated) original.push(JSON.stringify({ mediaUrls, isAiGenerated }));
  const requestHash =
    requestId ? createHash("sha256").update(JSON.stringify(original)).digest("hex") : null;
  async function existingRequest() {
    if (!requestId) return;
    const [existing] = await db.select().from(posts).where(eq(posts.requestId, requestId));
    if (existing && existing.requestHash !== requestHash)
      throw new InputError(
        "This request ID belongs to a different post. Check the original before retrying.",
      );
    if (existing?.status === "scheduled") wake();
    return existing;
  }
  const existing = await existingRequest();
  if (existing) return existing;
  if (automation) checkMessages(automation, true);
  if (action === "schedule" && (!scheduledAt || time.getTime() <= Date.now()))
    throw new InputError("Choose a future time with a timezone.");
  const [post] = await db.transaction(async (tx) => {
    if (accountId) await requireAccount(accountId, channel, tx);
    return edit
      ? tx
          .update(posts)
          .set({ ...data, revision: edit.nextRevision })
          .where(
            and(
              eq(posts.id, edit.id),
              eq(posts.revision, edit.revision),
              inArray(posts.status, ["draft", "scheduled"]),
              inArray(posts.kind, postKinds),
            ),
          )
          .returning()
      : tx
          .insert(posts)
          .values({ ...data, requestId, requestHash })
          .onConflictDoNothing()
          .returning();
  }).finally(() => {
    // Postgres may have committed even if its acknowledgement never reached us.
    if (!draft) wake();
  });
  if (!post) {
    const existing = await existingRequest();
    if (existing) return existing;
    throw new InputError("Post changed or already queued. Refresh the list.");
  }
  return post;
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
      accountId ? eq(posts.accountId, accountId) : undefined,
      status ? eq(posts.status, status) : undefined,
    ),
    desc(posts.updatedAt),
    offset,
  );
}
export async function cancelPost({ id, revision }: z.infer<typeof reviewed>) {
  const [post] = await db
    .update(posts)
    .set({ status: "cancelled", updatedAt: new Date(), retryAt: null, error: null })
    .where(and(eq(posts.id, id), eq(posts.revision, revision), inArray(posts.status, ["draft", "scheduled"])))
    .returning();
  if (!post) throw new InputError("Post changed or already sent. Refresh the list before cancelling.");
  return post;
}
export const ruleInput = z.strictObject({
  revision,
  id: z.uuid().optional(),
  requestId: z.uuid().toLowerCase().optional().describe("Fresh UUID on creation. Reuse for identical retries. Omit on edits."),
  accountId: z.uuid().toLowerCase(),
  ...messages,
  mediaId: z.string().regex(/^\d+$/).max(50).optional(),
  profileWide: z.boolean().optional().describe("Set true to target all posts and Reels. Omit mediaId."),
  enabled: z.boolean(),
});
export async function saveRule(input: z.infer<typeof ruleInput>) {
  const { id, revision, requestId, accountId, keyword, mediaId, profileWide, reply, dm, enabled } =
    ruleInput.parse(input);
  const edit = editTarget(id, revision, "list_rules");
  if (mediaId && profileWide) throw new InputError("Choose either mediaId or profileWide.");
  if (enabled && !mediaId && !profileWide)
    throw new InputError("Provide a mediaId or set profileWide to true for all posts and Reels.");
  checkMessages({ reply, dm }, enabled);
  const data = {
    accountId,
    keyword,
    mediaId: mediaId ?? null,
    reply: reply ?? null,
    dm: dm ?? null,
    enabled,
  };
  const [rule] = await db.transaction(async (tx) => {
    if (edit) {
      if (requestId) throw new InputError("Omit requestId when editing a rule.");
      await requireAccount(accountId, "instagram", tx, { allowInactive: !enabled });
      return tx
        .update(rules)
        .set({ ...data, revision: edit.nextRevision })
        .where(and(eq(rules.id, edit.id), eq(rules.revision, edit.revision)))
        .returning();
    }
    if (!requestId) throw new InputError("Provide a fresh requestId UUID for a new rule.");
    const requestHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
    const [created] = await tx.insert(ruleRequests).values({ requestId, requestHash })
      .onConflictDoNothing().returning();
    if (!created) {
      const [original] = await tx.select().from(ruleRequests)
        .where(eq(ruleRequests.requestId, requestId));
      if (original?.requestHash !== requestHash)
        throw new InputError("This request ID belongs to a different rule. Check list_rules.");
      return tx.select().from(rules).where(eq(rules.id, original.ruleId));
    }
    await requireAccount(accountId, "instagram", tx);
    return tx.insert(rules).values({ ...data, id: created.ruleId }).returning();
  });
  if (!rule) throw new InputError("Rule changed or no longer exists. Refresh the list.");
  return rule;
}
export function listRules() {
  return db.select().from(rules).orderBy(desc(rules.createdAt));
}
export function matchRule(newestFirst: Rule[], mediaId: string, comment: string) {
  const text = comment.toLowerCase();
  const eligible = newestFirst.filter(
    (rule) => rule.keyword === "*" || text.includes(rule.keyword.toLowerCase()),
  );
  return eligible.find((rule) => rule.mediaId === mediaId) ?? eligible.find((rule) => !rule.mediaId);
}
export async function deleteRule({ id, revision }: z.infer<typeof reviewed>) {
  const [rule] = await db.delete(rules)
    .where(and(eq(rules.id, id), eq(rules.revision, revision)))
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
