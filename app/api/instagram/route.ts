import { createHmac, randomInt } from "node:crypto";
import { z } from "zod";
import { and, eq, desc, isNotNull } from "drizzle-orm";
import { activeCredential } from "../../../lib/accounts";
import { matchRule } from "../../../lib/service";
import { equal } from "../../../lib/security";
import { accounts, instagramComments, posts, rules } from "../../../lib/schema";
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
  from: z.object({ id }),
  media: z.object({ id }),
  parent_id: z.string().nullish(),
});
const event = z.object({
  object: z.literal("instagram"),
  entry: z.array(
    z.object({
      id,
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
  for (const entry of parsed.data.entry) {
    const comments = new Map<string, z.infer<typeof comment>>();
    for (const change of entry.changes) {
      if (change.field !== "comments") continue;
      const { data: c } = comment.safeParse(change.value);
      if (c && !comments.has(c.id)) comments.set(c.id, c);
    }
    if (!comments.size) continue;
    // A new Reel can receive comments before its publish response arrives.
    // Request redelivery before claiming anything or applying a profile-wide fallback.
    const [pending] = await db.select({ id: posts.id }).from(posts)
      .innerJoin(accounts, eq(posts.accountId, accounts.id))
      .where(and(
        eq(accounts.externalId, entry.id), eq(accounts.channel, "instagram"),
        eq(posts.status, "sending"), isNotNull(posts.automation),
      )).limit(1);
    if (pending) return new Response(null, { status: 503, headers: { "Retry-After": "5" } });
    let queued = false;
    await db.transaction(async (tx) => {
      // Claim even when nothing matches. A replay must never apply a later rule.
      const claimed = await tx
        .insert(instagramComments)
        .values([...comments.keys()].sort().map((commentId) => ({ profileId: entry.id, commentId })))
        .onConflictDoNothing()
        .returning({ id: instagramComments.commentId });
      if (!claimed.length) return;
      const [profile] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.channel, "instagram"),
            eq(accounts.externalId, entry.id),
            activeCredential(),
          ),
        )
        .for("share");
      if (!profile) return;
      const matches = await tx
        .select()
        .from(rules)
        .where(and(eq(rules.accountId, profile.id), eq(rules.enabled, true)))
        .orderBy(desc(rules.createdAt));
      for (const { id } of claimed) {
        const c = comments.get(id)!;
        if (c.from.id === entry.id || c.parent_id) continue;
        const rule = matchRule(matches, c.media.id, c.text);
        if (!rule) continue;
        const replies = rule.publicReplies ?? (rule.reply ? [rule.reply] : []);
        const reply = replies.length ? replies[randomInt(replies.length)] : null;
        const kind = rule.dm ? "private" : "reply";
        const body = rule.dm ?? reply;
        if (!body) continue;
        await tx.insert(posts).values({
          body,
          kind,
          accountId: rule.accountId,
          channel: "instagram",
          commentId: c.id,
          ruleId: rule.id,
          sourceMediaId: c.media.id,
          status: "scheduled",
          scheduledAt: new Date(),
          requestId: [entry.id, c.id, kind].join(":"),
          publicReplyAfterDm: rule.dm ? reply : null,
        }).onConflictDoNothing();
        queued = true;
      }
    }).finally(() => {
      // A replay cannot wake a committed reply once the comment has been claimed.
      if (queued) wake();
    });
  }
  return new Response("ok");
}
