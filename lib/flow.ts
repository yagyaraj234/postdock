import { invalidVariable, longestText } from "./flow-variation";
import type { Rule } from "./schema";
import { publicReplyLimit } from "./channels";
import { z } from "zod";

export const assetId = z.string().regex(/^\d{13}-[0-9a-f]{64}\.(image|pdf|audio|video)$/);
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
export const audienceFields = z.enum(["city", "role", "tag", "email", "phone"]);
export const branchFields = z.enum(["city", "role", "tag"]);
const node = z.discriminatedUnion("type", [
  z.strictObject({
    id, type: z.literal("message"), text: z.string().max(1000).describe("DM copy. Use {{name|there}} or {{profile|us}} with a plain fallback."),
    alternate: z.string().max(1000).optional().describe("Reviewed B copy for this message. Same A/B assignment across the version."),
    rich: z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("cards") }),
      z.strictObject({ type: z.enum(["image", "pdf", "audio", "video"]), assetId: assetId.optional() }),
    ]).optional(),
    links: z.array(z.strictObject({ label: z.string().max(80), url: z.string().max(2048) })).max(3).optional(),
  }),
  z.strictObject({ id, type: z.literal("wait") }),
  z.strictObject({
    id, type: z.literal("question"), field: audienceFields, purpose: z.string().trim().max(180),
    choices: z.array(z.string().trim().max(40)).max(10).optional(),
  }),
  z.strictObject({
    id, type: z.literal("condition"), field: branchFields, purpose: z.string().trim().max(180),
    operator: z.enum(["equals", "notEquals"]), value: z.string().trim().max(40),
  }),
  z.strictObject({ id, type: z.literal("delay"), minutes: z.int() }),
  z.strictObject({ id, type: z.literal("split"), a: z.int(), b: z.int() }),
  z.strictObject({ id, type: z.literal("follow"), strict: z.boolean() }),
  z.strictObject({ id, type: z.literal("end") }),
]);
const reminder = z.strictObject({
  delayMinutes: z.int().min(1).max(1439),
  text: z.string().max(1000),
});
const terms = z.array(z.string().max(100)).max(20);
export const adDisclosure = "Reply YES TRACK to share this reply as an ad conversion. Any other reply continues privately.";
export const flowSchema = z.strictObject({
  version: z.literal(1),
  accountId: z.uuid().toLowerCase(),
  scope: z.discriminatedUnion("type", [
    z.strictObject({ type: z.literal("media"), mediaId: z.string().max(100) }),
    z.strictObject({ type: z.literal("permalink"), permalink: z.string().trim().max(2048) }),
    z.strictObject({ type: z.literal("next") }),
    z.strictObject({ type: z.literal("profile") }),
    z.strictObject({ type: z.literal("share"), mediaId: z.string().max(100) }),
    z.strictObject({ type: z.literal("ad"), event: z.enum(["comment", "referral"]), adId: z.string().max(100),
      conversion: z.literal("consented_reply").optional().describe("Requires a wait after an opener containing: " + adDisclosure),
    }),
    z.strictObject({ type: z.literal("dm"), cooldownSeconds: z.int().positive().max(86400).optional() }),
    z.strictObject({ type: z.literal("story"), event: z.enum(["reply", "reaction", "mention"]), storyId: z.string().regex(/^\d{1,100}$/).optional() }),
    z.strictObject({ type: z.literal("attachment") }),
    z.strictObject({ type: z.literal("unset") }),
  ]),
  reminders: z.strictObject({
    incompleteFollow: reminder.optional(),
    unclickedLink: reminder.optional(),
  }).optional(),
  recovery: z.strictObject({ keyword: z.string().trim().max(100), text: z.string().trim().max(1000) }).optional(),
  publicCap: z.int().positive().optional(),
  oncePerPost: z.boolean().optional(),
  includeThreads: z.boolean().optional(),
  publicReplies: z.array(z.string().max(1000)).max(publicReplyLimit).optional(),
  trigger: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("keywords"), keywords: terms, exclusions: terms.optional(),
      match: z.enum(["substring", "whole_word"]).optional(),
      allowTypos: z.boolean().optional().describe("Opt in to one edit or adjacent swap for single-word keywords of at least three characters."),
    }),
    z.strictObject({ type: z.literal("any_comment"), exclusions: terms.optional() }),
  ]),
  entry: id,
  layout: z.record(id, z.strictObject({ x: z.number(), y: z.number() })).optional(),
  nodes: z.array(node).max(100),
  edges: z.array(z.strictObject({ from: id, exit: z.enum(["next", "reply", "answered", "skip", "yes", "no", "unknown", "absent", "a", "b"]), to: id })).max(300),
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
  delay: ["next"], split: ["a", "b"], condition: ["yes", "no", "absent"],
  message: ["next"], wait: ["reply"], question: ["answered", "skip"], follow: ["yes", "no", "unknown"], end: [],
};

export function nextNode(flow: Flow, id: string, exit: FlowExit) {
  const edge = flow.edges.find((e) => e.from === id && e.exit === exit);
  return flow.nodes.find((n) => n.id === edge?.to);
}

export function variants(node: Extract<FlowNode, { type: "message" }>) {
  return node.alternate === undefined ? [node.text] : [node.text, node.alternate];
}

export function renderMessage(node: Extract<FlowNode, { type: "message" }>) {
  const format = node.rich && { image: "Image", pdf: "PDF", audio: "Audio", video: "Video", cards: node.links?.length === 1 ? "Card" : "Carousel" }[node.rich.type];
  return [(format ? "[" + format + "] " : "") + node.text, ...(node.links ?? []).map(({ label, url }) => label + ": " + url)].join("\n");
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

export function postPath(link: string) {
  return /^https:\/\/(?:www\.)?instagram\.com\/(p\/[\w-]+|reel\/[\w-]+)\/?(?:[?#].*)?$/.exec(link.trim())?.[1];
}

const containsLink = /:\/\/|[\w-]+\.[a-z]{2,}/i;

export function inboxTarget(scope: Flow["scope"]) {
  return (scope.type === "ad" && scope.event === "referral") || scope.type === "story" || scope.type === "dm" || scope.type === "share";
}

export function validateFlow(flow: Flow, accountId: string) {
  const issues: { nodeId?: string; message: string }[] = [];
  const conversion = flow.scope.type === "ad" && flow.scope.conversion;
  if (flow.accountId !== accountId) issues.push({ message: "Check the target account." });
  if (inboxTarget(flow.scope)) {
    if (flow.publicReplies?.length || flow.includeThreads || flow.recovery || flow.publicCap || flow.oncePerPost)
      issues.push({ message: "Remove comment settings before publishing a Story, DM, ad referral or share flow." });
    if (flow.scope.type === "story" && flow.scope.event === "mention" && flow.scope.storyId)
      issues.push({ message: "A mention comes from another profile’s Story. Remove the selected Story." });
  }
  if (flow.scope.type === "ad" && !/^\d+$/.test(flow.scope.adId)) issues.push({ message: "Select a verified ad." });
  if (flow.scope.type === "unset") issues.push({ message: "Select an explicit target." });
  if (flow.scope.type === "permalink" && !postPath(flow.scope.permalink))
    issues.push({ message: "Enter an Instagram permalink for a post or Reel." });
  if ((flow.scope.type === "media" || flow.scope.type === "share") && !/^\d+$/.test(flow.scope.mediaId))
    issues.push({ message: "Select a numeric media ID." });
  if (flow.trigger.type === "keywords" &&
    (!flow.trigger.keywords.length || flow.trigger.keywords.some((k) => !k.trim() || k.trim() === "*")))
    issues.push({ message: "Enter a keyword or choose any comment." });
  if (flow.trigger.exclusions?.some(k => !k.trim()))
    issues.push({ message: "Complete or remove blank exclusions." });
  if (flow.publicReplies?.some((r) => !r.trim())) issues.push({ message: "Complete each public reply." });
  if (flow.recovery) {
    const { keyword, text } = flow.recovery;
    const wait = nextNode(flow, flow.entry, "next");
    const target = wait && nextNode(flow, wait.id, "reply");
    if (wait?.type !== "wait" || !target || target.type === "end")
      issues.push({ message: "Recovery requires a wait after the opener and a connected offer." });
    if (!keyword.trim() || /^(stop|unsubscribe|opt out)$/i.test(keyword.trim()) ||
      !text.toLowerCase().split(/[^\p{L}\p{N}\p{M}_-]+/u).includes(keyword.toLowerCase()))
      issues.push({ message: "Include one valid recovery keyword in the public instructions." });
  }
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
    if (node.type === "delay" && (node.minutes < 1 || node.minutes > 1440))
      issues.push({ nodeId: node.id, message: "Delay must be 1–1440 minutes." });
    if (node.type === "split" && (node.a < 1 || node.b < 1 || node.a + node.b !== 100))
      issues.push({ nodeId: node.id, message: "Use two positive weights that total 100." });
    if (node.type === "condition") {
      if (!node.purpose || !node.value || containsLink.test(node.purpose) || containsLink.test(node.value) || /[\r\n]/.test(node.purpose + node.value))
        issues.push({ nodeId: node.id, message: "Enter the question purpose and a plain choice." });
    }
    if ((node.type === "condition" || node.type === "split" || node.type === "delay") &&
      (node.id === flow.entry || flow.edges.some(e => e.from === flow.entry && e.to === node.id)))
      issues.push({ nodeId: node.id, message: "Wait for a qualifying reply before branching or delaying." });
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
      const texts = variants(node);
      if ((!conversion || node.id !== flow.entry) && texts.some(text => text.includes(adDisclosure)))
        issues.push({ nodeId: node.id, message: "Remove the ad conversion disclosure from messages without conversion reporting." });
      if (texts.some(text => !text.trim())) issues.push({ nodeId: node.id, message: "Enter a message." });
      if (texts.some(invalidVariable) || node.links?.some(link => /\{\{|\}\}/.test(link.label + " " + link.url)))
        issues.push({ nodeId: node.id, message: "Use {{name|there}} or {{profile|us}} as separate words in message text only. Give each variable a plain fallback of 1–60 characters." });
      if (node.rich && node.id === flow.entry)
        issues.push({ nodeId: node.id, message: "Wait for a qualifying reply before sending rich messages." });
      if (node.rich && node.rich.type !== "cards" && !node.rich.assetId)
        issues.push({ nodeId: node.id, message: "Choose a private upload from this profile." });
      if (node.rich && (texts.some(text => containsLink.test(text)) || node.links?.some(link => containsLink.test(link.label))))
        issues.push({ nodeId: node.id, message: "Place destinations only in labelled card URL fields." });
      if (node.rich && (node.rich.type === "cards") !== !!node.links?.length)
        issues.push({ nodeId: node.id, message: "Use one labelled link per card. Send file links in a separate step." });
      for (const link of node.links ?? []) {
        if (!link.label.trim() || !validFlowLink(link.url))
          issues.push({ nodeId: node.id, message: "Add a label and a public HTTPS link." });
      }
      if (texts.some(text => renderMessage({ ...node, text: longestText(text) }).length > 1000))
        issues.push({ nodeId: node.id, message: "Keep the message including links within 1000 characters." });
    }
  }
  if (!nodes.has(flow.entry)) issues.push({ nodeId: flow.entry, message: "Missing entry step." });
  for (const { from, to } of flow.edges) {
    if (!nodes.has(from)) issues.push({ nodeId: from, message: "Missing source." });
    if (!nodes.has(to)) issues.push({ nodeId: from, message: "Missing target " + to });
  }
  const entry = nodes.get(flow.entry);
  if (conversion && (entry?.type !== "message" ||
      variants(entry).some(text => !text.endsWith(adDisclosure)) || nextNode(flow, flow.entry, "next")?.type !== "wait" || flow.recovery))
    issues.push({ nodeId: flow.entry, message: "End the opener with the ad conversion disclosure and wait for a reply. Disable recovery." });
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
    if (no.type === "message" && variants(no).some(text => profilePrompt(longestText(text), "@" + "a".repeat(30)).length > 1000))
      issues.push({ nodeId: no.id, message: "Keep the prompt including the profile link within 1000 characters." });
    if (no.type !== "message" || no.rich || no.links?.length || variants(no).some(text => containsLink.test(text))
      || (after && after.type !== "end") || flow.edges.filter(edge => edge.to === no.id).length !== 1)
      issues.push({ nodeId: node.id, message: "Use a plain text prompt connected only to this no exit." });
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

function wholeWord(text: string, keyword: string) {
  const literal = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])${literal}(?![\\p{L}\\p{M}\\p{N}_])`, "u").test(text);
}

function oneTypo(word: string, keyword: string) {
  const a = [...word], b = [...keyword];
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length > b.length) return a.slice(i + 1).join("") === b.slice(i).join("");
  if (a.length < b.length) return b.slice(i + 1).join("") === a.slice(i).join("");
  return a.slice(i + 1).join("") === b.slice(i + 1).join("") ||
    (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2).join("") === b.slice(i + 2).join(""));
}

export function triggerDecision(trigger: Flow["trigger"], comment: string) {
  const text = comment.toLowerCase();
  if (trigger.exclusions?.some(value => text.includes(value.trim().toLowerCase())))
    return { matched: false, reason: "Excluded phrase matched before the trigger." };
  if (trigger.type === "any_comment") return { matched: true, reason: "Any comment." };
  const whole = trigger.match === "whole_word";
  for (const value of trigger.keywords) {
    const keyword = value.toLowerCase();
    if (whole ? wholeWord(text, keyword.trim()) : text.includes(keyword))
      return { matched: true, reason: whole ? "Whole word matched." : "Substring matched." };
  }
  if (trigger.allowTypos) {
    const keywords = trigger.keywords.map(k => k.trim().toLowerCase()).filter(k => /^[\p{L}\p{M}\p{N}_]{3,}$/u.test(k));
    for (const [word] of text.matchAll(/[\p{L}\p{M}\p{N}_]+/gu)) {
      if (word.length <= 102 && keywords.some(keyword => oneTypo(word, keyword)))
        return { matched: true, reason: "Matched with typo tolerance." };
    }
  }
  return { matched: false, reason: whole ? "No whole word matched." : "Trigger did not match." };
}

// Callers supply enabled candidates for a single account in newest-first order.
export function matchRule<T extends Rule | { flow: Flow }>(newestFirst: T[], mediaId: string, comment: string) {
  let fallback: T | undefined;
  for (const candidate of newestFirst) {
    const { scope, trigger } = "flow" in candidate ? candidate.flow : legacyFlow(candidate);
    if (!triggerDecision(trigger, comment).matched) continue;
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
