import type { Rule } from "./schema";
import { publicReplyLimit } from "./channels";
import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const audienceFields = z.enum(["city", "role", "tag", "email", "phone"]);
const node = z.discriminatedUnion("type", [
  z.strictObject({
    id, type: z.literal("message"), text: z.string().max(1000),
    links: z.array(z.strictObject({ label: z.string().max(80), url: z.string().max(2048) })).max(3).optional(),
  }),
  z.strictObject({ id, type: z.literal("wait") }),
  z.strictObject({
    id, type: z.literal("question"), field: audienceFields, purpose: z.string().trim().max(180),
    choices: z.array(z.string().trim().max(40)).max(10).optional(),
  }),
  z.strictObject({ id, type: z.literal("follow"), strict: z.boolean() }),
  z.strictObject({ id, type: z.literal("end") }),
]);
const reminder = z.strictObject({
  delayMinutes: z.int().min(1).max(1439),
  text: z.string().max(1000),
});
export const flowSchema = z.strictObject({
  version: z.literal(1),
  accountId: z.uuid().toLowerCase(),
  scope: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("media"), mediaId: z.string().max(100) }),
    z.strictObject({ type: z.literal("profile") }),
    z.strictObject({ type: z.literal("attachment") }),
    z.strictObject({ type: z.literal("unset") }),
  ]),
  reminders: z.strictObject({
    incompleteFollow: reminder.optional(),
    unclickedLink: reminder.optional(),
  }).optional(),
  publicReplies: z.array(z.string().max(1000)).max(publicReplyLimit).optional(),
  trigger: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("keywords"), keywords: z.array(z.string().max(100)).max(20) }),
    z.strictObject({ type: z.literal("any_comment") }),
  ]),
  entry: id,
  layout: z.record(id, z.strictObject({ x: z.number(), y: z.number() })).optional(),
  nodes: z.array(node).max(100),
  edges: z.array(z.strictObject({ from: id, exit: z.enum(["next", "reply", "answered", "skip", "yes", "no", "unknown"]), to: id })).max(300),
});
export type Flow = z.infer<typeof flowSchema>;
export type FlowNode = Flow["nodes"][number];

export type Question = Extract<FlowNode, { type: "question" }>;

export function questionPrompt(node: Question, retry = false) {
  const format = node.choices?.join(" / ") ?? (node.field === "phone" ? "+ and country code, then number" : "email address");
  return (retry ? "Invalid answer. One last try. " : "") + "Optional " + node.field + " (" + format + "). Purpose: " + node.purpose
    + ". To let this profile save, reuse and export it for 30 days, reply YES followed by your answer. Reply SKIP to pass or STOP to opt out and erase.";
}

export type FlowExit = Flow["edges"][number]["exit"];
export const exits: Record<FlowNode["type"], FlowExit[]> = {
  message: ["next"], wait: ["reply"], question: ["answered", "skip"], follow: ["yes", "no", "unknown"], end: [],
};

export function nextNode(flow: Flow, id: string, exit: FlowExit) {
  const edge = flow.edges.find((e) => e.from === id && e.exit === exit);
  return flow.nodes.find((n) => n.id === edge?.to);
}

export function renderMessage(node: Extract<FlowNode, { type: "message" }>) {
  return [node.text, ...(node.links ?? []).map(({ label, url }) => label + ": " + url)].join("\n");
}

export const followCheckLimit = 4;

export function profilePrompt(text: string, handle: string) {
  if (!/^@[a-z0-9._]{1,30}$/i.test(handle)) return text;
  return text + "\nProfile: https://www.instagram.com/" + handle.slice(1) + "/";
}

export function previewOpener(flow: Flow) {
  const entry = flow.nodes.find((node) => node.id === flow.entry);
  return { dm: entry?.type === "message" ? renderMessage(entry) : null, publicReplies: flow.publicReplies ?? [] };
}

export function validFlowLink(link: string) {
  if (!URL.canParse(link)) return false;
  const url = new URL(link);
  return url.protocol === "https:" && !url.username && !url.password;
}

const containsLink = /:\/\/|[\w-]+\.[a-z]{2,}/i;

export function validateFlow(flow: Flow, accountId: string) {
  const issues: { nodeId?: string; message: string }[] = [];
  if (flow.accountId !== accountId) issues.push({ message: "Check the target account." });
  if (flow.scope.type === "unset") issues.push({ message: "Select an explicit target." });
  if (flow.scope.type === "media" && !/^\d+$/.test(flow.scope.mediaId))
    issues.push({ message: "Select a numeric media ID." });
  if (flow.trigger.type === "keywords" &&
    (!flow.trigger.keywords.length || flow.trigger.keywords.some((k) => !k.trim() || k.trim() === "*")))
    issues.push({ message: "Enter a keyword or choose any comment." });
  if (flow.publicReplies?.some((r) => !r.trim())) issues.push({ message: "Complete each public reply." });
  const { incompleteFollow, unclickedLink } = flow.reminders ?? {};
  if (incompleteFollow && (!incompleteFollow.text.trim() || containsLink.test(incompleteFollow.text)))
    issues.push({ message: "Use a plain text reminder without links before follow verification." });
  if (incompleteFollow && !flow.nodes.some(n => n.type === "follow" && n.strict))
    issues.push({ message: "An incomplete follow reminder requires a verified follow check." });
  if (unclickedLink && (!unclickedLink.text.trim() || !flow.nodes.some(n => n.type === "message" && n.links?.length)))
    issues.push({ message: "An unclicked link reminder needs reminder text and a labelled link in the flow." });
  if ((incompleteFollow || unclickedLink) && !flow.nodes.some(n => n.type === "wait"))
    issues.push({ message: "Wait for a reply before sending a reminder." });
  const nodes = new Map<string, FlowNode>();
  for (const node of flow.nodes) {
    if (nodes.has(node.id)) issues.push({ nodeId: node.id, message: "Duplicate step ID." });
    nodes.set(node.id, node);
    if (node.type === "question") {
      if (!node.purpose || containsLink.test(node.purpose) || /[\r\n]/.test(node.purpose))
        issues.push({ nodeId: node.id, message: "Explain the purpose in one line without links." });
      const choices = node.choices ?? [];
      if (node.field === "email" || node.field === "phone" ? node.choices !== undefined
        : choices.length < 2 || choices.length !== new Set(choices).size ||
          choices.some(value => !value || containsLink.test(value) || /[\r\n/]/.test(value)))
        issues.push({ nodeId: node.id, message: "Use distinct plain choices for city, role or tag only." });
      if (node.id === flow.entry || flow.edges.some(e => e.from === flow.entry && e.to === node.id))
        issues.push({ nodeId: node.id, message: "Wait for a qualifying reply before asking a question." });
    }
    if (node.type === "message") {
      if (!node.text.trim()) issues.push({ nodeId: node.id, message: "Enter a message." });
      for (const link of node.links ?? []) {
        if (!link.label.trim() || !validFlowLink(link.url))
          issues.push({ nodeId: node.id, message: "Add a label and a public HTTPS link." });
      }
      if (renderMessage(node).length > 1000)
        issues.push({ nodeId: node.id, message: "Keep the message including links within 1000 characters." });
    }
  }
  if (!nodes.has(flow.entry)) issues.push({ nodeId: flow.entry, message: "Missing entry step." });
  for (const { from, to } of flow.edges) {
    if (!nodes.has(from)) issues.push({ nodeId: from, message: "Missing source." });
    if (!nodes.has(to)) issues.push({ nodeId: from, message: "Missing target " + to });
  }
  const entry = nodes.get(flow.entry);
  if (entry?.type === "end" && !flow.publicReplies?.length)
    issues.push({ nodeId: entry.id, message: "Add a message or a public reply." });
  if (entry?.type === "wait") issues.push({ nodeId: entry.id, message: "Wait requires an opener." });
  if (entry?.type === "follow") issues.push({ nodeId: entry.id, message: "Checking a follow requires a response." });
  for (const { from, to, exit } of flow.edges) {
    const source = nodes.get(from);
    if (source && !exits[source.type].includes(exit))
      issues.push({ nodeId: from, message: "Invalid exit: " + exit });
    if (from === flow.entry && nodes.get(to)?.type === "follow")
      issues.push({ nodeId: to, message: "Checking a follow requires a response." });
    if (from === flow.entry && nodes.get(to)?.type === "message")
      issues.push({ nodeId: to, message: "Another DM requires a qualifying response." });
    if (nodes.get(to)?.type === "wait" && nodes.get(from)?.type !== "message")
      issues.push({ nodeId: to, message: "Wait requires a message." });
  }
  for (const node of flow.nodes) {
    if (node.type !== "follow" || !node.strict) continue;
    const unknown = nextNode(flow, node.id, "unknown");
    if (unknown && unknown.type !== "end")
      issues.push({ nodeId: node.id, message: "The unknown exit must wait for a verified follow." });
    const no = nextNode(flow, node.id, "no");
    if (!no || no.type === "end") continue;
    const after = nextNode(flow, no.id, "next");
    // Account handles can change between publication and delivery.
    if (no.type === "message" && profilePrompt(no.text, "@" + "a".repeat(30)).length > 1000)
      issues.push({ nodeId: no.id, message: "Keep the prompt including the profile link within 1000 characters." });
    if (no.type !== "message" || no.links?.length || containsLink.test(no.text)
      || (after && after.type !== "end") || nextNode(flow, node.id, "yes")?.id === no.id)
      issues.push({ nodeId: node.id, message: "Use only one plain text prompt on the no exit." });
  }
  const active = new Set<string>();
  const seen = new Set<string>();
  function visit(id: string) {
    if (active.has(id)) issues.push({ nodeId: id, message: "Cycle is not allowed." });
    if (seen.has(id)) return;
    active.add(id);
    seen.add(id);
    for (const edge of flow.edges) if (edge.from === id) visit(edge.to);
    active.delete(id);
  }
  visit(flow.entry);
  for (const id of nodes.keys()) {
    if (!seen.has(id)) issues.push({ nodeId: id, message: "Unreachable step." });
  }
  for (const node of flow.nodes) {
    for (const exit of exits[node.type]) {
      const count = flow.edges.filter((edge) => edge.from === node.id && edge.exit === exit).length;
      if (count > 1 || (!count && node.type !== "message"))
        issues.push({ nodeId: node.id, message: "Connect one target for " + exit });
    }
  }
  return issues;
}

export function legacyFlow(rule: Rule): Flow {
  return {
    version: 1,
    accountId: rule.accountId,
    scope: rule.mediaId ? { type: "media", mediaId: rule.mediaId } : { type: "profile" },
    trigger: rule.trigger ?? (rule.keyword === "*" ? { type: "any_comment" } : { type: "keywords", keywords: [rule.keyword] }),
    publicReplies: rule.publicReplies ?? (rule.reply ? [rule.reply] : []),
    entry: "open",
    nodes: [rule.dm ? { id: "open", type: "message", text: rule.dm } : { id: "open", type: "end" }],
    edges: [],
  };
}

// Callers supply enabled candidates for a single account in newest-first order.
export function matchRule<T extends Rule | { flow: Flow }>(newestFirst: T[], mediaId: string, comment: string) {
  const text = comment.toLowerCase();
  let fallback: T | undefined;
  for (const candidate of newestFirst) {
    const { scope, trigger } = "flow" in candidate ? candidate.flow : legacyFlow(candidate);
    if (trigger.type === "keywords" && !trigger.keywords.some((value) => text.includes(value.toLowerCase())))
      continue;
    if (scope.type === "media" && scope.mediaId === mediaId) return candidate;
    if (scope.type === "profile") fallback ??= candidate;
  }
  return fallback;
}

export function sampleFlow(accountId: string, mode: "direct" | "conversation"): Flow {
  const flow: Flow = {
    version: 1, accountId, scope: { type: "unset" }, trigger: { type: "any_comment" },
    entry: "open",
    nodes: [{ id: "open", type: "message", text: "Thanks for your comment!" }],
    edges: [],
  };
  if (mode === "conversation") {
    flow.nodes = [
      { id: "open", type: "message", text: "Reply to get the link." },
      { id: "response", type: "wait" },
      { id: "offer", type: "message", text: "Here is the link.", links: [{ label: "Open", url: "https://example.com" }] },
    ];
    flow.edges = [
      { from: "open", exit: "next", to: "response" },
      { from: "response", exit: "reply", to: "offer" },
    ];
  }
  return flow;
}
