import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";

import { resetDatabase, testDatabaseUrl } from "./database.mjs";

const target = process.env.TEST_DATABASE_URL;
test(
  "multi-account delivery, scheduling, webhook replay and disconnect",
  { skip: !target },
  async (t) => {
    process.env.DATABASE_URL = testDatabaseUrl(target).href;
    process.env.APP_URL = "http://127.0.0.1:3467";
    process.env.POSTDOCK_SIMULATION = "1";
    process.env.ACCOUNT_KEY = "1".repeat(64);
    process.env.INSTAGRAM_APP_SECRET = "test";
    process.env.INSTAGRAM_VERIFY_TOKEN = "verify";
    const { db } = await import("../lib/db");
    const { connect, disconnect, listAccounts, withAccountLock } = await import("../lib/accounts");
    const { listRules, listPosts, savePost, saveRule, cancelPost } = await import("../lib/service");
    const { POST } = await import("../app/api/instagram/route");
    const { deliver, drain } = await import("../lib/queue");
    t.after(async () => {
      await drain();
      await db.$client.end();
    });
    await resetDatabase(db.$client);
    const calls: { url: string; auth: string | null; body: string }[] = [];
    const firstDmStarted = Promise.withResolvers<void>();
    const firstDmReceipt = Promise.withResolvers<void>();
    const lateDmStarted = Promise.withResolvers<void>();
    const lateDmReceipt = Promise.withResolvers<void>();
    t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      const auth = new Headers(options.headers).get("Authorization");
      const body = String(options.body);
      if (url.includes("instagram.com") && url.includes("/me?"))
        return Response.json({ user_id: auth!.slice(-3), username: "user" + auth!.slice(-3) });
      if (url.endsWith("subscribed_apps")) return Response.json({ success: true });
      if (url.endsWith("userinfo")) return Response.json({ sub: "member", name: "Member" });
      if (url.endsWith("getChat")) return Response.json({ result: { id: -123, title: "Test" } });
      if (url.includes("threads.net/v1.0/me?"))
        return Response.json({ id: "91", username: "threads" });
      calls.push({ url, auth, body });
      if (url.endsWith("messages")) {
        const { recipient } = JSON.parse(body);
        if (recipient.comment_id === "7") {
          firstDmStarted.resolve();
          await firstDmReceipt.promise;
        }
        if (recipient.comment_id === "80") {
          lateDmStarted.resolve();
          await lateDmReceipt.promise;
        }
        if (recipient.comment_id === "78") return new Response(null, { status: 400 });
        if (recipient.comment_id === "79") return new Response(null, { status: 500 });
        return Response.json({ message_id: "dm" });
      }
      if (url.endsWith("sendMessage")) return Response.json({ result: { message_id: 55 } });
      if (url.includes("fields=status"))
        return Response.json({ status: "FINISHED", status_code: "FINISHED" });
      return Response.json({ id: "222" });
    });
    const profiles = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        connect({ channel: "instagram", token: "test-token-" + (100 + i) }),
      ),
    );
    const a = profiles[5];
    assert.equal((await connect({ channel: "instagram", token: "replacement-105" })).id, a.id);
    const listed = await listAccounts();
    assert.equal(listed.length, 6);
    const publicFields = ["channel", "connected", "expiresAt", "externalId", "id", "name", "refreshFailedAt"];
    for (const profile of profiles) assert.deepEqual(Object.keys(profile).sort(), publicFields);
    for (const profile of listed)
      assert.deepEqual(Object.keys(profile).sort(), [...publicFields, "instagramCapabilities"].sort());
    const image = {
      accountId: a.id,
      channel: "instagram",
      kind: "image",
      body: "test",
      action: "schedule",
      requestId: randomUUID(),
      scheduledAt: new Date(Date.now() + 60000).toISOString(),
      mediaUrl: "https://example.org/photo.jpg",
    } as const;
    process.env.ACCOUNT_KEY = "2".repeat(64);
    try {
      const draft = await savePost({
        accountId: a.id,
        channel: "instagram",
        action: "draft",
        body: "test",
        kind: "image",
      });
      assert.equal(draft.status, "draft");
      const paused = await saveRule({
        requestId: randomUUID(),
        accountId: profiles[1].id,
        keyword: "paused",
        reply: "test",
        enabled: false,
      });
      assert.equal(paused.enabled, false);
    } finally {
      process.env.ACCOUNT_KEY = "1".repeat(64);
    }
    await assert.rejects(savePost({ ...image, channel: "threads" }));
    await assert.rejects(savePost({ ...image, scheduledAt: "2020-01-01T00:00:00Z" }));
    const post = await savePost(image);
    await deliver(post.id);
    assert.equal(calls.length, 0);
    await cancelPost(post);
    await assert.rejects(savePost({ ...image, id: post.id, revision: post.revision }));
    const expectedMessage = "Here are the links:\nhttps://example.org/job-one\nhttps://example.org/job-two";
    for (const account of [profiles[0], a])
      await saveRule({
        requestId: randomUUID(),
        accountId: account.id,
        keyword: "link",
        mediaId: "20",
        reply: "yes",
        dm: account.id === a.id ? expectedMessage : "https://example.org/other-account",
        enabled: true,
      });
    function hook(secret: string, media = "20", from = "42", id = "7", profileId = "105") {
      const body = JSON.stringify({
        object: "instagram",
        entry: [
          {
            id: profileId,
            changes: [
              {
                field: "comments",
                value: {
                  id,
                  text: "LINK please",
                  media: { id: media, media_product_type: "FEED" },
                  from: { id: from },
                },
              },
            ],
          },
        ],
      });
      const signature = createHmac("sha256", secret).update(body).digest("hex");
      return POST(
        new Request("https://example.org/api/instagram", {
          method: "POST",
          body,
          headers: { "x-hub-signature-256": "sha256=" + signature },
        }),
      );
    }
    assert.equal((await hook("invalid")).status, 403);
    await hook("test", "21", "55", "9");
    await hook("test", "20", "105", "10");
    await Promise.all([hook("test"), hook("test")]);
    try {
      assert.ok(await Promise.race([firstDmStarted.promise.then(() => true), wait(1500, false)]));
      assert.ok(!(await listPosts({ accountId: a.id })).some((p) => p.kind === "reply"));
      assert.ok(!calls.some((c) => c.url.endsWith("/7/replies")));
      const rule = (await listRules()).find((r) => r.accountId === a.id && r.mediaId === "20")!;
      await saveRule({
        id: rule.id, revision: rule.revision, accountId: a.id, keyword: "link", mediaId: "20",
        reply: "Updated reply", dm: expectedMessage, enabled: true,
      });
    } finally {
      firstDmReceipt.resolve();
    }
    for (let i = 0; i < 100 && calls.length < 2; i++) await wait(20);
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.auth === "Bearer replacement-105"));
    assert.deepEqual(
      calls.filter((c) => c.url.endsWith("/105/messages")).map((c) => JSON.parse(c.body)),
      [{ recipient: { comment_id: "7" }, message: { text: expectedMessage } }],
    );
    assert.deepEqual(calls.filter((c) => c.url.endsWith("/7/replies")).map((c) => JSON.parse(c.body)),
      [{ message: "yes" }]);
    assert.equal((await listPosts({ accountId: profiles[0].id })).length, 0);
    const telegram = await connect({ channel: "telegram", token: "123:token", chatId: "-123" });
    const msg = {
      channel: "telegram",
      kind: "text",
      body: "test",
      accountId: telegram.id,
      action: "publish",
      requestId: randomUUID(),
    } as const;
    const immediate = await savePost(msg);
    await Promise.all([deliver(immediate.id), deliver(immediate.id)]);
    assert.equal((await savePost(msg)).id, immediate.id);
    const readPublished = async () => (await listPosts({ accountId: telegram.id, status: "published" }))
      .find((post) => post.id === immediate.id);
    for (let i = 0; i < 100 && !(await readPublished()); i++) await wait(20);
    assert.equal((await readPublished())?.remoteId, "55");
    assert.equal(calls.filter((c) => c.url.endsWith("/sendMessage")).length, 1);
    // Lose the acknowledgement after a real commit with an otherwise idle queue.
    const transact = db.transaction.bind(db);
    async function loseCommit(run: () => Promise<unknown>) {
      await wait(100);
      const mock = t.mock.method(db, "transaction", async (...args: Parameters<typeof transact>) => {
        await transact(...args);
        throw Error("Lost commit acknowledgement");
      }, { times: 1 });
      try {
        await assert.rejects(run, /Lost commit/);
      } finally {
        mock.mock.restore();
      }
    }
    const lost = { ...msg, requestId: randomUUID() };
    await loseCommit(() => savePost(lost));
    for (let i = 0; i < 100 && calls.length < 4; i++) await wait(20);
    assert.equal(calls.filter((c) => c.url.endsWith("/sendMessage")).length, 2);
    await savePost(lost);
    await loseCommit(() => hook("test", "20", "42", "77"));
    await hook("test", "20", "42", "77");
    for (let i = 0; i < 100 && calls.length < 6; i++) await wait(20);
    assert.equal(calls.filter((c) => c.url.endsWith("/77/replies")).length, 1);
    assert.equal(calls.filter((c) => c.url.endsWith("/105/messages") &&
      JSON.parse(c.body).recipient.comment_id === "77").length, 1);
    assert.equal(calls.filter((c) => c.url.endsWith("/sendMessage")).length, 2);

    const linkedin = await connect({ channel: "linkedin", token: "member-token" });
    const threads = await connect({ channel: "threads", token: "threads-token" });
    await savePost({
      ...image,
      requestId: randomUUID(),
      scheduledAt: new Date(Date.now() + 350).toISOString(),
    });
    await savePost({
      accountId: linkedin.id,
      channel: "linkedin",
      kind: "text",
      body: "text",
      action: "publish",
      requestId: randomUUID(),
    });
    await savePost({
      accountId: threads.id,
      channel: "threads",
      kind: "text",
      body: "text",
      action: "publish",
      requestId: randomUUID(),
    });
    for (let i = 0; i < 70 && (await listPosts({ status: "published" })).length < 9; i++)
      await wait(100);
    assert.equal((await listPosts({ status: "published" })).length, 9);
    assert.ok(calls.some((c) => c.url.endsWith("/105/media_publish")));
    assert.ok(calls.some((c) => c.url.endsWith("/91/threads_publish")));
    assert.ok(calls.some((c) => c.url.endsWith("/ugcPosts")));

    await Promise.all([hook("test", "20", "42", "78"), hook("test", "20", "42", "79")]);
    for (let i = 0; i < 100 && (await listPosts({ accountId: a.id, status: "failed" })).length < 2; i++)
      await wait(20);
    const failedDms = await listPosts({ accountId: a.id, status: "failed" });
    assert.deepEqual(failedDms.map((p) => p.commentId).sort(), ["78", "79"]);
    assert.ok(failedDms.every((p) => p.kind === "private" && !p.remoteId));
    assert.ok(failedDms.some((p) => p.error?.includes("Delivery uncertain")));
    assert.ok(!(await listPosts({ accountId: a.id })).some((p) =>
      p.kind === "reply" && (p.commentId === "78" || p.commentId === "79")));
    assert.ok(!calls.some((c) => /\/(78|79)\/replies$/.test(c.url)));

    const removingProfile = profiles[1];
    await saveRule({
      requestId: randomUUID(), accountId: removingProfile.id, mediaId: "20",
      keyword: "link", dm: expectedMessage, reply: "Sent", enabled: true,
    });
    await hook("test", "20", "42", "80", removingProfile.externalId);
    try {
      assert.ok(await Promise.race([lateDmStarted.promise.then(() => true), wait(1500, false)]));
      await disconnect(removingProfile.id);
    } finally {
      lateDmReceipt.resolve();
    }
    const readLateDm = async () => (await listPosts({ accountId: removingProfile.id }))
      .find((p) => p.commentId === "80" && p.kind === "private");
    for (let i = 0; i < 100 && !(await readLateDm())?.remoteId; i++) await wait(20);
    const lateDm = await readLateDm();
    assert.equal(lateDm?.status, "cancelled");
    assert.equal(lateDm.remoteId, "dm");
    assert.ok(!(await listPosts({ accountId: removingProfile.id })).some((p) => p.kind === "reply"));
    assert.ok(!calls.some((c) => c.url.endsWith("/80/replies")));

    await savePost({ ...image, requestId: randomUUID() });
    const [removed, concurrentPost, concurrentRule, event] = await Promise.allSettled([
      disconnect(a.id),
      savePost({ ...image, requestId: randomUUID() }),
      saveRule({
        requestId: randomUUID(),
        accountId: a.id,
        keyword: "*",
        reply: "Concurrent",
        profileWide: true,
        enabled: true,
      }),
      hook("test", "20", "42", "36"),
    ]);
    if (removed.status === "rejected") throw removed.reason;
    assert.deepEqual(Object.keys(removed.value).sort(), publicFields);
    for (const result of [concurrentPost, concurrentRule])
      if (result.status === "rejected") assert.match(result.reason.message, /active account/);
    assert.ok(event.status === "fulfilled" && event.value.ok);
    assert.ok((await listRules()).filter((r) => r.accountId === a.id).every((r) => !r.enabled));
    assert.ok((await listPosts({ accountId: a.id })).every((p) => !["preparing", "sending"].includes(p.status)));
    assert.equal((await listPosts({ status: "scheduled" })).length, 0);
    assert.equal((await listRules()).find((r) => r.accountId === a.id)?.enabled, false);
    await assert.rejects(savePost({ ...image, requestId: randomUUID() }), /active account/);
    const original = globalThis.fetch;
    const { posts } = await import("../lib/schema");
    // Fill all four workers, with two jobs waiting to poll and two awaiting HTTP responses.
    const preparing = profiles[3];
    const signals: AbortSignal[] = [];
    const heldMedia = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      if (!url.endsWith("/media")) return original(url, options);
      const signal = options.signal!;
      signals.push(signal);
      if (signals.length > 2) await wait(5000, undefined, { signal });
      return Response.json({ id: "22" });
    });
    const batch = await Promise.all(Array.from({ length: 4 }, () =>
      savePost({
        ...image, accountId: preparing.id, action: "publish", scheduledAt: undefined,
        requestId: randomUUID(),
      }),
    ));
    for (let i = 0; i < 100 && signals.length < batch.length; i++) await wait(20);
    assert.equal(signals.length, batch.length);
    await disconnect(preparing.id.toUpperCase());
    assert.ok(signals.every((signal) => signal.aborted));
    const next = await savePost({ ...msg, requestId: randomUUID() });
    const published = async () => (await listPosts({ status: "published" })).some((p) => p.id === next.id);
    for (let i = 0; i < 50 && !(await published()); i++) await wait(20);
    assert.ok(await published());
    const cancelled = await listPosts({ accountId: preparing.id, status: "cancelled" });
    assert.equal(cancelled.length, batch.length);
    heldMedia.mock.restore();

    for (const [channel, profile] of [["instagram", profiles[2]], ["threads", threads]] as const) {
      const [pending] = await db
        .insert(posts)
        .values({
          channel,
          accountId: profile.id,
          kind: "image",
          mediaUrl: image.mediaUrl,
          body: "Cancelled during preparation",
          status: "scheduled",
          scheduledAt: new Date(),
        })
        .returning();
      const start = calls.length;
      const delayed = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
        if (url.includes("fields=status")) {
          await disconnect(profile.id);
          await connect({ channel, token: "replacement-" + profile.externalId });
        }
        return original(url, options);
      });
      await deliver(pending.id);
      delayed.mock.restore();
      const requests = calls.slice(start);
      assert.ok(requests.some((call) => call.url.includes("fields=status")));
      assert.ok(!requests.some((call) => call.url.endsWith("_publish")));
      const cancelled = (await listPosts()).find((row) => row.id === pending.id)!;
      assert.equal(cancelled.status, "cancelled");
      assert.equal(cancelled.remoteId, null);
    }
    const reconnect = () => connect({ channel: "telegram" as const, token: "123:token", chatId: "-123" });
    // Hold disconnect just before its transaction and let a direct delivery claim the row.
    const gate = Promise.withResolvers<void>();
    const held = withAccountLock(telegram.id, () => gate.promise);
    const blocked = await savePost({ ...msg, requestId: randomUUID() });
    const removing = disconnect(telegram.id.toUpperCase());
    const before = calls.length;
    const delivery = deliver(blocked.id);
    try {
      for (let i = 0; i < 50; i++) {
        const current = (await listPosts()).find((row) => row.id === blocked.id)!;
        if (current.status === "preparing") break;
        await wait(10);
      }
      assert.equal((await listPosts()).find((row) => row.id === blocked.id)?.status, "preparing");
    } finally {
      gate.resolve();
      await Promise.all([held, removing, delivery]);
    }
    assert.equal(calls.length, before);
    assert.equal((await listPosts()).find((row) => row.id === blocked.id)?.status, "cancelled");
    await reconnect();
    for (const beforeResponse of [true, false]) {
      let sends = 0;
      const delayed = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
        if (!url.endsWith("/sendMessage")) return original(url, options);
        sends++;
        await disconnect(telegram.id);
        if (beforeResponse) await reconnect();
        return Response.json({}, { status: 429 });
      });
      const pending = await savePost({ ...msg, requestId: randomUUID() });
      await deliver(pending.id);
      if (!beforeResponse) await reconnect();
      const cancelled = (await listPosts()).find((row) => row.id === pending.id)!;
      assert.equal(cancelled.status, "cancelled");
      assert.equal(cancelled.retryAt, null);
      await deliver(pending.id);
      assert.equal(sends, 1);
      delayed.mock.restore();
    }
    const [carousel] = await db.insert(posts).values({
      channel: "instagram", accountId: profiles[4].id, kind: "carousel", body: "Open roles",
      mediaUrls: ["https://example.org/one.jpg", "https://example.org/two.jpg"],
      status: "scheduled", scheduledAt: new Date(),
    }).returning();
    const beforeCarousel = calls.length;
    await Promise.all([deliver(carousel.id), deliver(carousel.id)]);
    assert.equal(calls.slice(beforeCarousel).filter((c) => c.url.endsWith("/media_publish")).length, 1);
    assert.equal((await listPosts()).find((p) => p.id === carousel.id)?.remoteId, "222");

    const [reel] = await db.insert(posts).values({
      channel: "instagram", accountId: profiles[4].id, kind: "video", body: "Covered Reel",
      mediaUrl: "https://example.org/reel.mp4", coverUrl: "https://example.org/cover.jpg",
      status: "scheduled", scheduledAt: new Date(),
    }).returning();
    const beforeReel = calls.length;
    await Promise.all([deliver(reel.id), deliver(reel.id)]);
    const reelCalls = calls.slice(beforeReel);
    assert.deepEqual(reelCalls.filter((c) => c.url.endsWith("/media"))
      .map((c) => new URLSearchParams(c.body).get("cover_url")), [reel.coverUrl]);
    assert.equal(reelCalls.filter((c) => c.url.endsWith("/media_publish")).length, 1);

    const { reconcileInstagramPublish, recoverStaleDeliveries } = await import("../lib/delivery");
    const { eq } = await import("drizzle-orm");
    const profile = profiles[4];
    const pendingDeadline = await savePost({
      ...image, accountId: profile.id, requestId: randomUUID(), scheduledAt: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.equal(+pendingDeadline.holdAfter!, +pendingDeadline.scheduledAt! + 300_000);
    const deadlineGate = Promise.withResolvers<void>();
    const deadlineLock = withAccountLock(profile.id, () => deadlineGate.promise);
    const beforeDeadline = calls.length;
    await db.update(posts).set({ scheduledAt: new Date(Date.now() - 1000) })
      .where(eq(posts.id, pendingDeadline.id));
    const concurrent = [deliver(pendingDeadline.id), deliver(pendingDeadline.id)];
    try {
      const readScheduled = async () =>
        (await listPosts({ accountId: profile.id })).find((row) => row.id === pendingDeadline.id)!;
      for (let i = 0; i < 50 && (await readScheduled()).status === "scheduled"; i++) await wait(10);
      assert.equal((await readScheduled()).status, "preparing");
      await db.update(posts).set({ holdAfter: new Date(Date.now() - 1000) })
        .where(eq(posts.id, pendingDeadline.id));
    } finally {
      deadlineGate.resolve();
      await Promise.all([deadlineLock, ...concurrent]);
    }
    const heldSchedule = (await listPosts({ accountId: profile.id, status: "held" }))[0];
    assert.equal(heldSchedule.id, pendingDeadline.id);
    assert.equal(heldSchedule.remoteId, null);
    assert.equal(calls.length, beforeDeadline);
    assert.equal((await cancelPost(heldSchedule)).status, "cancelled");

    const [retryable] = await db.insert(posts).values({
      accountId: profile.id, channel: "instagram", kind: "image", mediaUrl: image.mediaUrl,
      body: "Safe retry past the original schedule window", status: "scheduled",
      scheduledAt: new Date(Date.now() - 600_000), holdAfter: new Date(Date.now() - 300_000),
      retryAt: new Date(Date.now() - 1000), retryCount: 1,
    }).returning();
    const beforeSafeRetry = calls.length;
    await Promise.all([deliver(retryable.id), deliver(retryable.id)]);
    assert.equal(calls.slice(beforeSafeRetry).filter(({ url }) => url.endsWith("/media_publish")).length, 1);

    const [unconfirmed] = await db.insert(posts).values({
      channel: "instagram", accountId: profile.id, kind: "image", body: "Lost Instagram publish response",
      mediaUrl: "https://example.org/photo.jpg", status: "scheduled", scheduledAt: new Date(),
      automation: { keyword: "link", dm: "Here are the links." },
    }).returning();
    let publishRequests = 0;
    let reconciliationRequests = 0;
    let persistedContainer;
    const fixture = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      if (url.endsWith("/media_publish")) {
        publishRequests++;
        const [sending] = await db.select().from(posts).where(eq(posts.id, unconfirmed.id));
        persistedContainer = sending.instagramContainerId;
        return new Response(null, { status: 502 });
      }
      if (url.includes("/222?fields=id,status_code")) {
        reconciliationRequests++;
        return Response.json({ id: "222", status_code: "PUBLISHED" });
      }
      if (url.includes("/333?fields=id,status_code"))
        return Response.json({ id: "333", status_code: "EXPIRED" });
      return original(url, options);
    });
    try {
      await deliver(unconfirmed.id);
      assert.equal(persistedContainer, "222");
      const [failed] = await db.select().from(posts).where(eq(posts.id, unconfirmed.id));
      assert.equal(failed.status, "failed");
      assert.ok(failed.instagramReconcileAt);
      await assert.rejects(reconcileInstagramPublish({ ...failed, accountId: a.id }));
      await assert.rejects(reconcileInstagramPublish({ ...failed, accountId: profile.id, revision: failed.revision - 1 }));
      assert.equal(reconciliationRequests, 0);
      const unresolved = await reconcileInstagramPublish({ ...failed, accountId: profile.id });
      assert.equal(unresolved.instagramContainerStatus, "PUBLISHED");
      assert.equal(unresolved.status, "failed");
      assert.equal(unresolved.remoteId, null);
      assert.equal(reconciliationRequests, 1);
      assert.ok(!(await listRules()).some((rule) => rule.mediaId === "222"));

      // A stopped worker may have started the final request without recording its outcome.
      await db.update(posts).set({ status: "sending", updatedAt: new Date(Date.now() - 16 * 60_000) })
        .where(eq(posts.id, failed.id));
      await recoverStaleDeliveries();
      const [interrupted] = await db.select().from(posts).where(eq(posts.id, failed.id));
      assert.equal(interrupted.status, "failed");
      assert.ok(interrupted.instagramReconcileAt);

      // A receipt durably recorded by a late worker is stronger than container status alone.
      const r2UploadExpiresAt = new Date(Date.now() + 3600_000);
      await db.update(posts).set({
        remoteId: "303", r2UploadExpiresAt, r2Media: [{ id: randomUUID(), kind: "image" }],
      }).where(eq(posts.id, failed.id));
      const receipt = await reconcileInstagramPublish({ ...interrupted, accountId: profile.id });
      assert.equal(receipt.status, "published");
      assert.equal(receipt.remoteId, "303");
      assert.equal(receipt.instagramReconcileAt, null);
      assert.equal(+receipt.r2CleanupAt!, +r2UploadExpiresAt + 60_000);
      assert.equal((await listRules()).filter((rule) => rule.mediaId === "303").length, 1);
      assert.equal((await reconcileInstagramPublish({ ...receipt, accountId: profile.id })).status, "published");
      assert.equal((await listRules()).filter((rule) => rule.mediaId === "303").length, 1);
      assert.equal(publishRequests, 1);

      const [expired] = await db.insert(posts).values({
        channel: "instagram", accountId: profile.id, kind: "image", body: "Expired publication attempt",
        status: "failed", instagramContainerId: "333", instagramReconcileAt: new Date(),
      }).returning();
      const checked = await reconcileInstagramPublish({ ...expired, accountId: profile.id });
      assert.equal(checked.status, "failed");
      assert.equal(checked.instagramContainerStatus, "EXPIRED");
      assert.equal(checked.instagramReconcileAt, null);
      assert.equal(checked.r2CleanupAt, null);
      assert.equal(publishRequests, 1);
    } finally {
      fixture.mock.restore();
    }

    const { checkQueue } = await import("./queue");
    await checkQueue(t, telegram.id, profiles[0].id);
  },
);
