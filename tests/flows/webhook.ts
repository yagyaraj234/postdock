import { createHmac } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { call, profile, setProvider } from "./harness";

const { POST } = await import("../../app/api/instagram/route");

export function webhook(entry: object) {
  const body = JSON.stringify({ object: "instagram", entry: [entry] });
  const signature = createHmac("sha256", process.env.INSTAGRAM_APP_SECRET!).update(body).digest("hex");
  return POST(new Request("http://localhost/api/instagram", {
    method: "POST", headers: { "x-hub-signature-256": "sha256=" + signature }, body,
  }));
}

export function comment(id: string, commentId: string, participantId: string, text = "link", mediaId = id + "77", time = Date.now()) {
  return webhook({ id, time, changes: [{ field: "comments", value: {
    id: commentId, text, from: { id: participantId }, media: { id: mediaId },
  } }] });
}

export function message(id: string, participantId: string, mid: string, text = "yes", timestamp = Date.now()) {
  return webhook({ id, messaging: [{ sender: { id: participantId }, recipient: { id }, timestamp, message: { mid, text } }] });
}

type Delivery = {
  profileId: string;
  recipient: { id?: string; comment_id?: string };
  message: { text: string };
  id: string;
};
export const deliveries: Delivery[] = [];
type Receipt = (delivery: Delivery) => Promise<Response> | Response;
let receipt: Receipt | undefined;
export function setReceipt(handler?: Receipt) { receipt = handler; }

setProvider((url, init) => {
  const match = url.match(/\/(\d+)\/messages$/);
  if (!match) return;
  const delivery = { ...JSON.parse(String(init.body)), profileId: match[1], id: "mid-" + crypto.randomUUID() };
  deliveries.push(delivery);
  return receipt ? receipt(delivery) : Response.json({ message_id: delivery.id });
});

export async function eventually(check: () => boolean | Promise<boolean>) {
  const until = performance.now() + 10000;
  while (!await check()) {
    if (performance.now() > until) throw Error("Expected simulated outcome did not arrive");
    await delay(20);
  }
}

export async function publish(id: string, overrides = {}) {
  const { id: accountId } = await profile(id);
  const draft = {
    version: 1, accountId, scope: { type: "media", mediaId: id + "77" },
    trigger: { type: "keywords", keywords: ["link"] }, entry: "open",
    nodes: [
      { id: "open", type: "message", text: "Reply for " + id },
      { id: "wait", type: "wait" },
      { id: "offer", type: "message", text: "Offer " + id },
    ],
    edges: [{ from: "open", exit: "next", to: "wait" }, { from: "wait", exit: "reply", to: "offer" }],
    ...overrides,
  };
  const { flows: [saved] } = await call("manage_flow", {
    accountId, action: "save", requestId: crypto.randomUUID(), name: "Offer " + id, draft,
  });
  const { flows: [published] } = await call("manage_flow", {
    accountId, action: "publish", id: saved.id, revision: saved.revision,
  });
  // Database publication timestamps have finer precision than signed events.
  await delay(2);
  return published;
}
