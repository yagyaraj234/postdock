import { z } from "zod";
import { eq, and, desc, inArray } from "drizzle-orm";
import { db } from "./db";
import { posts } from "./schema";
import { channels, limits, statuses } from "./channels";
import { activeAccount } from "./accounts";
import { InputError } from "./security";
import { wake } from "./queue";

export const byId = z.object({ id: z.uuid() });
export const postInput = z.object({
  id: z.uuid().optional().describe("Existing draft or scheduled post to replace. Omit to create."),
  requestId: z.uuid().optional().describe("Reuse this UUID on retries of a create request."),
  accountId: z.uuid().optional(),
  channel: z.enum(channels),
  body: z.string().trim().min(1).max(4096),
  kind: z.enum(["text", "image", "video"]),
  mediaUrl: z
    .url({ protocol: /^https$/ })
    .max(4096)
    .optional(),
  action: z.enum(["draft", "schedule", "publish"]),
  scheduledAt: z.iso.datetime({ offset: true }).optional(),
});
export async function savePost(input: z.infer<typeof postInput>) {
  const { id, requestId, accountId, channel, body, kind, mediaUrl, action, scheduledAt } =
    postInput.parse(input);
  const draft = action === "draft";
  if (!draft && !accountId) throw new InputError("Choose a connected account.");
  if (accountId) await activeAccount(accountId, channel);
  if ((kind === "text" && mediaUrl) || (kind !== "text" && !mediaUrl && !draft))
    throw new InputError("Provide an HTTPS media URL for images and videos only.");
  if (channel === "instagram" && kind === "text" && !draft)
    throw new InputError("Instagram needs an image or video.");
  if (channel === "linkedin" && kind !== "text")
    throw new InputError("LinkedIn supports text posts here.");
  const limit = channel === "telegram" && mediaUrl ? 1024 : limits[channel];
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
    status: draft ? ("draft" as const) : ("scheduled" as const),
    scheduledAt: draft ? null : time,
    updatedAt: new Date(),
  };
  async function retry() {
    if (id || !requestId) return;
    const [existing] = await db.select().from(posts).where(eq(posts.requestId, requestId));
    if (
      existing &&
      (existing.accountId !== data.accountId ||
        existing.channel !== channel ||
        existing.body !== body ||
        existing.kind !== kind ||
        existing.mediaUrl !== data.mediaUrl ||
        (existing.scheduledAt === null) !== draft ||
        (action === "schedule" && existing.scheduledAt?.getTime() !== time.getTime()))
    )
      throw new InputError(
        "This request ID belongs to a different post. Check the original before retrying.",
      );
    return existing;
  }
  if (action === "schedule" && (!scheduledAt || time.getTime() <= Date.now())) {
    const existing = await retry();
    if (existing) return existing;
    throw new InputError("Choose a future time with a timezone.");
  }
  const [post] = id
    ? await db
        .update(posts)
        .set(data)
        .where(
          and(
            eq(posts.id, id),
            inArray(posts.status, ["draft", "scheduled"]),
            inArray(posts.kind, ["image", "video", "text"]),
          ),
        )
        .returning()
    : await db
        .insert(posts)
        .values({ ...data, requestId })
        .onConflictDoNothing()
        .returning();
  if (!post) {
    const existing = await retry();
    if (existing) return existing;
    throw new InputError("Post changed or already queued. Refresh the list.");
  }
  if (!draft) wake();
  return post;
}
export const filters = z.object({
  accountId: z.uuid().optional(),
  status: z.enum(statuses).optional(),
  offset: z.number().int().nonnegative().default(0),
});
export function listPosts(input: z.input<typeof filters> = {}) {
  const { accountId, status, offset } = filters.parse(input);
  return db
    .select()
    .from(posts)
    .where(
      and(
        accountId ? eq(posts.accountId, accountId) : undefined,
        status ? eq(posts.status, status) : undefined,
      ),
    )
    .orderBy(desc(posts.updatedAt), desc(posts.id))
    .limit(100)
    .offset(offset);
}
export async function cancelPost(id: string) {
  const [post] = await db
    .update(posts)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(posts.id, id), inArray(posts.status, ["draft", "scheduled"])))
    .returning();
  if (!post) throw new InputError("Only drafts or queued posts can be cancelled.");
  return post;
}
export function explain(e: unknown) {
  if (e instanceof InputError) return e.message;
  if (e instanceof z.ZodError) {
    const issue = e.issues[0];
    return issue.path.join(".") + " — " + issue.message;
  }
  return "Request failed. Check server configuration and refresh before retrying.";
}
