import { createHmac } from "node:crypto";
import { z } from "zod";
import { and, eq, isNotNull, desc } from "drizzle-orm";
import { equal } from "../../../lib/security";
import { accounts, posts, rules } from "../../../lib/schema";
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
    const matches = await db
      .select({ rule: rules })
      .from(rules)
      .innerJoin(accounts, eq(accounts.id, rules.accountId))
      .where(
        and(
          eq(accounts.channel, "instagram"),
          eq(accounts.externalId, entry.id),
          isNotNull(accounts.token),
          eq(rules.enabled, true),
        ),
      )
      .orderBy(desc(rules.createdAt));
    for (const change of entry.changes) {
      if (change.field !== "comments") continue;
      const { data: c } = comment.safeParse(change.value);
      if (!c || c.from.id === entry.id || c.parent_id) continue;
      const eligible = matches.filter(
        ({ rule }) =>
          rule.keyword === "*" || c.text.toLowerCase().includes(rule.keyword.toLowerCase()),
      );
      const rule = (
        eligible.find(({ rule }) => rule.mediaId === c.media.id) ??
        eligible.find(({ rule }) => !rule.mediaId)
      )?.rule;
      if (!rule) continue;
      const jobs = [];
      for (const kind of ["reply", "private"] as const) {
        const body = kind === "reply" ? rule.reply : rule.dm;
        if (body)
          jobs.push({
            body,
            kind,
            accountId: rule.accountId,
            channel: "instagram" as const,
            commentId: c.id,
            status: "scheduled" as const,
            scheduledAt: new Date(),
            requestId: [entry.id, c.id, kind].join(":"),
          });
      }
      if (jobs.length) {
        await db.insert(posts).values(jobs).onConflictDoNothing();
        wake();
      }
    }
  }
  return new Response("ok");
}
