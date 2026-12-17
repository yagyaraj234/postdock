import { longestText } from "./flow-variation";
import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "./db";
import { renderMessage, variants, validFlowLink, type Flow, type FlowNode } from "./flow";
import { flowEvents, flowRuns, flowVersions, posts, type Post } from "./schema";
import { InputError, open, seal } from "./security";

type Message = Extract<FlowNode, { type: "message" }>;
const context = "instagram:offer-link";

// 36-character UUID, one link index and 28 bytes of AES-GCM overhead in base64url.
const tokenLength = 87;

export function checkTrackedLength(flow: Flow) {
  for (const node of flow.nodes) {
    if (node.type !== "message" || !node.links?.length) continue;
    const links = node.links.map(({ label }) => ({ label, url: process.env.APP_URL + "/c/" + "x".repeat(tokenLength) }));
    if (variants(node).some(text => renderMessage({ ...node, links, text: longestText(text) }).length > 1000))
      throw new InputError(node.id + " — Keep the message including tracked links within 1000 characters.");
  }
}

// The post identifies the immutable account, run and version. No destination comes from the URL.
export function trackLinks(post: Post & { richLinks?: Message["links"] }, node: Message) {
  const links = node.links!.map(({ label }, index) => ({
    label, url: process.env.APP_URL + "/c/" + Buffer.from(seal(post.id + index, context), "base64").toString("base64url"),
  }));
  post.richLinks = links;
  post.body = renderMessage({ ...node, links });
  if (post.body.length > 1000) throw new InputError("Keep the message including tracked links within 1000 characters.");
}

export async function resolveOffer(token: string, clicked: boolean) {
  if (token.length !== tokenLength || Buffer.from(token, "base64url").toString("base64url") !== token) return;
  let target;
  try {
    target = open(token, context);
  } catch {
    return;
  }
  const postId = target.slice(0, -1);
  const index = Number(target.at(-1));
  return db.transaction(async tx => {
    const [match] = await tx.select({
      accountId: flowRuns.accountId, runId: flowRuns.id, nodeId: posts.nodeId, flow: flowVersions.flow,
    }).from(posts).innerJoin(flowRuns, eq(posts.runId, flowRuns.id))
      .innerJoin(flowVersions, eq(flowRuns.versionId, flowVersions.id))
      .where(and(eq(posts.id, postId), or(
        inArray(posts.status, ["sending", "published"]),
        and(eq(posts.status, "failed"), eq(flowRuns.status, "uncertain")),
      )))
      .for("update", { of: flowRuns });
    if (!match) return;
    const { accountId, runId, nodeId, flow } = match;
    const node = flow.nodes.find(n => n.id === nodeId);
    const url = node?.type === "message" && node.links?.[index]?.url;
    if (!url || !validFlowLink(url)) return;
    if (clicked) await tx.insert(flowEvents).values({
      accountId, runId, nodeId, kind: "click", eventId: "click:" + postId + ":" + index, data: { index },
    }).onConflictDoNothing();
    return new URL(url).href;
  });
}
