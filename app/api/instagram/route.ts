import { commentAd } from "../../../lib/flow-ads";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { pendingNextPost } from "../../../lib/flow-target";
import { and, eq, isNotNull, or, sql } from "drizzle-orm";
import { activeCredential } from "../../../lib/accounts";
import { retainComments } from "../../../lib/flow-recovery";
import { startComment } from "../../../lib/flow-public";
import { activeCandidates } from "../../../lib/flow-candidates";
import { storyCatalog } from "../../../lib/flow-story";
import { receive } from "../../../lib/flow-events";
import { equal } from "../../../lib/security";
import { accounts, instagramComments, posts } from "../../../lib/schema";
import { db } from "../../../lib/db";
import { wake } from "../../../lib/queue";

export function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  if (
    p.get("hub.mode") === "subscribe" &&
    equal(p.get("hub.verify_token") || "", process.env.INSTAGRAM_VERIFY_TOKEN)
  )
    return new Response(p.get("hub.challenge"));
  return new Response(null, { status: 403 });
}
const id = z.string().regex(/^\d+$/);
const comment = z.object({
  id,
  text: z.string(),
  from: z.object({ id, username: z.string().regex(/^[a-zA-Z0-9_]{1,30}$/).optional().catch(undefined) }),
  ad_id: z.unknown().optional(),
  media: z.object({ id, ad_id: z.unknown().optional() }),
  parent_id: z.string().nullish(),
});
const event = z.object({
  object: z.literal("instagram"),
  entry: z.array(
    z.object({
      id,
      time: z.int().positive().optional(),
      messaging: z.array(z.unknown()).default([]),
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })).default([]),
    }),
  ),
});
const maxBytes = 1024 * 1024;
export async function POST(req: Request) {
  const secret = process.env.INSTAGRAM_APP_SECRET;
  const signature = req.headers.get("x-hub-signature-256") ?? "";
  if (!secret || !/^sha256=[a-f0-9]{64}$/.test(signature))
    return new Response(null, { status: 403 });
  if (Number(req.headers.get("content-length")) > maxBytes)
    return new Response(null, { status: 413 });
  if (!req.body) return new Response(null, { status: 400 });
  const reader = req.body.getReader();
  const buffer = new Uint8Array(maxBytes);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > maxBytes) {
      await reader.cancel();
      return new Response(null, { status: 413 });
    }
    buffer.set(value, size);
    size += value.byteLength;
  }
  const bytes = buffer.subarray(0, size);
  const mac = createHmac("sha256", secret).update(bytes).digest("hex");
  if (!equal(signature, "sha256=" + mac)) return new Response(null, { status: 403 });
  const parsed = event.safeParse(await new Response(bytes).json().catch(() => null));
  if (!parsed.success) return new Response(null, { status: 400 });
  let retryComments = false;
  for (const entry of parsed.data.entry) {
    const comments = new Map<string, z.infer<typeof comment>>();
    for (const change of entry.changes) {
      if (change.field !== "comments") continue;
      const { data: c } = comment.safeParse(change.value);
      if (c && !comments.has(c.id)) comments.set(c.id, c);
    }
    if (!comments.size && !entry.messaging.length) continue;
    // A new Reel can receive comments before its publish response arrives.
    // Leave these comments unclaimed for retry. Later entries may contain opt-outs.
    const [pending] = !comments.size ? [] : await db.select({ id: posts.id }).from(posts)
      .innerJoin(accounts, eq(posts.accountId, accounts.id))
      .where(and(
        eq(accounts.externalId, entry.id), eq(accounts.channel, "instagram"),
        eq(posts.status, "sending"), or(isNotNull(posts.automation), pendingNextPost),
      )).limit(1);

    const stories = await storyCatalog(entry.id, entry.messaging);
    let queued = false;
    await db.transaction(async (tx) => {
      // Claim even when nothing matches. A replay must never apply a later rule.
      const claimed = pending || !comments.size ? [] : await tx
        .insert(instagramComments)
        .values([...comments.keys()].sort().map((commentId) => ({ profileId: entry.id, commentId })))
        .onConflictDoNothing()
        .returning({ id: instagramComments.commentId });
      if (!claimed.length && !entry.messaging.length) return;
      const [profile] = await tx
        .select({ id: accounts.id, active: sql<boolean>`${activeCredential()}` })
        .from(accounts)
        .where(
          and(
            eq(accounts.channel, "instagram"),
            eq(accounts.externalId, entry.id),
          ),
        )
        .for("no key update");
      if (!profile) return;
      for (const event of entry.messaging) if (await receive(tx, profile.id, entry.id, event, stories)) queued = true;
      if (!profile.active || !claimed.length) return;
      const time = entry.time ?? Date.now();
      const occurredAt = new Date(time < 1e12 ? time * 1000 : time);
      const expiresAt = new Date(+occurredAt + 7 * 86400000);
      const fresh = claimed.map(({ id }) => {
        const c = comments.get(id)!;
        return { ...c, adId: commentAd(entry.id, c) };
      });
      if (await retainComments(tx, profile.id, entry.id, fresh.filter(c => c.adId === undefined), entry.time ? occurredAt : undefined)) queued = true;
      if (!Number.isFinite(+expiresAt) || +occurredAt > Date.now() || +expiresAt <= Date.now()) return;
      const matches = await activeCandidates(profile.id, tx, occurredAt);
      for (const c of fresh) {
        if (c.adId === null || (c.adId && !entry.time)) continue;
        if (await startComment(tx, profile.id, entry.id, c, matches, expiresAt)) queued = true;
      }
    }).finally(() => {
      // A replay cannot wake a committed reply once the comment has been claimed.
      if (queued) wake();
    });
    if (pending) retryComments = true;
  }
  if (retryComments) return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
  return new Response("ok");
}
