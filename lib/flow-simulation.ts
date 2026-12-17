import { matchAd, verifyAd } from "./flow-ads";
import { conditionExit, splitExit } from "./flow-branches";
import { personalize } from "./flow-variation";
import { eq } from "drizzle-orm";
import { accounts } from "./schema";
import { z } from "zod";
import { matchDM, skippedDM } from "./flow-dm";
import { instagramSimulation, verifyInstagramMedia } from "./accounts";
import { branchFields, inboxTarget, questionPrompt, type Flow, type FlowNode, followCheckLimit, profilePrompt, matchRule, nextNode, renderMessage, triggerDecision, validateFlow } from "./flow";
import { activeCandidates } from "./flow-candidates";
import { listFlows } from "./flow-store";
import { matchStory, verifyStory } from "./flow-story";
import { resolvePermalink } from "./flow-target";
import { db } from "./db";
import { InputError } from "./security";

const minute = z.number().int().nonnegative().optional();
export const scenarioSchema = z.strictObject({
  mediaId: z.string().regex(/^\d{1,100}$/, "Enter a numeric sample media ID.").optional(),
  comment: z.string().max(2200),
  ad: z.strictObject({ event: z.enum(["referral", "comment"]), adId: z.string().regex(/^\d{1,100}$/) }).optional(),
  answers: z.array(z.strictObject({
    field: branchFields, purpose: z.string().trim().min(1).max(180), value: z.string().trim().min(1).max(40),
  })).max(3).optional().describe("Synthetic choices only. Never reads private audience data."),
  sampleKey: z.string().min(1).max(100).optional().describe("Synthetic participant key for split assignment only."),
  dmEvent: z.enum(["dm", "share"]).optional(),
  storyEvent: z.enum(["reply", "reaction", "mention"]).optional(),
  events: z.array(z.discriminatedUnion("type", [
    z.strictObject({ type: z.enum(["reply", "click", "expire", "skip"]), minute }),
    z.strictObject({ type: z.literal("answered"), choice: z.string().trim().min(1).max(40).optional(), minute }),
    z.strictObject({ type: z.literal("follow"), state: z.enum(["yes", "no", "unknown"]), minute }),
  ])).max(100).optional(),
});

export type Scenario = z.infer<typeof scenarioSchema>;

function trace(flow: Flow, handle: string, { events = [], sampleKey = "sample", answers = [] }: Scenario, legacy = false) {
  const steps: { nodeId: string; type: string; text: string; minute: number; note?: string }[] = [];
  function known(node: Extract<FlowNode, { type: "condition" | "question" }>) {
    const answer = answers.find(a => a.field === node.field);
    return answer?.purpose === node.purpose ? answer.value : undefined;
  }
  let minute = 0;
  let wakeAt = 0;
  let expiresAt = (inboxTarget(flow.scope) ? 1 : 7) * 24 * 60;
  let linkSent = false;
  let checks = 0;
  let responded = false;
  let clicked = false;
  let reminded = false;
  let pending: { nodeId: string; minute: number; text: string; path: string } | undefined;
  function schedule(nodeId: string, path: keyof NonNullable<Flow["reminders"]>) {
    const reminder = flow.reminders?.[path];
    if (!reminder || !responded || reminded || pending?.path === path || clicked) return;
    pending = { nodeId, path, minute: minute + reminder.delayMinutes, text: reminder.text };
  }
  function dispatch(before: number) {
    if (!pending || pending.minute >= before || pending.minute >= expiresAt) return;
    steps.push({ nodeId: pending.nodeId, minute: pending.minute, type: "reminder", text: pending.text });
    pending = undefined;
    reminded = true;
  }
  const prompted = new Set<string>();
  function step(nodeId: string, type: string, text: string, note?: string) {
    steps.push({ nodeId, type, text, minute, note });
  }

  function dm(node: Extract<FlowNode, { type: "message" }>, prompt = false) {
    const render = (copy: string) => {
      const text = legacy ? copy : personalize(copy, handle);
      return prompt ? profilePrompt(text, handle) : renderMessage({ ...node, text });
    };
    step(node.id, "dm", render(node.text), node.alternate ? "B · " + render(node.alternate) : undefined);
  }

  function advance(node: FlowNode | undefined) {
    while (node) {
      const { id } = node;
      if (node.type === "message") {
        dm(node);
        if (node.links?.length) {
          linkSent = true;
          schedule(id, "unclickedLink");
        }
      }
      if (id === flow.entry && flow.publicReplies?.length) {
        const count = flow.publicReplies.length;
        step(id, "public", flow.publicReplies[0], count > 1 ? "One possible public reply (1 of " + count + ")." : undefined);
      }
      if (node.type === "end") break;
      if (node.type === "delay") {
        step(id, "delay", "Wait " + node.minutes + " minutes, then check eligibility.");
        wakeAt = Math.min(minute + node.minutes, expiresAt);
        // Queued runs cannot send a reminder until the delay has finished.
        if (pending?.path === "unclickedLink") pending.minute = Math.max(wakeAt, pending.minute);
        return node;
      }
      if (node.type === "split") {
        const exit = splitExit(node, flow.accountId, sampleKey);
        step(id, "split", "a " + node.a + "% / b " + node.b + "% → " + exit, "Stable for this profile, step and sample key.");
        node = nextNode(flow, id, exit);
        continue;
      }
      if (node.type === "condition") {
        const exit = conditionExit(node, known(node));
        step(id, "condition", node.field + " → " + exit);
        node = nextNode(flow, id, exit);
        continue;
      }
      if (node.type === "question") {
        const value = known(node);
        if (value && node.choices?.includes(value)) {
          step(id, "answered", "Known choice for this purpose.");
          node = nextNode(flow, id, "answered");
          continue;
        }
        step(id, "dm", questionPrompt(node));
        return node;
      }
      if (node.type !== "message") {
        step(id, "wait", node.type === "wait" ? "Waiting for a reply." : "Waiting for a follow check.");
        return node;
      }
      node = nextNode(flow, id, "next");
    }
  }

  let waiting = advance(flow.nodes.find((n) => n.id === flow.entry));
  function resume(before: number) {
    while (waiting?.type === "delay" && wakeAt <= before) {
      minute = wakeAt;
      dispatch(minute);
      if (minute >= expiresAt) {
        step(waiting.id, "expired", "Messaging window expired.");
        pending = undefined;
        waiting = undefined;
        return false;
      }
      waiting = advance(nextNode(flow, waiting.id, "next"));
    }
    return true;
  }

  for (const event of events) {
    if (event.minute !== undefined && event.minute < minute)
      throw new InputError("Provide sample events in chronological order.");
    if (!resume(event.minute ?? (event.type === "expire" ? minute : Infinity))) break;
    minute = event.minute ?? minute;
    dispatch(minute);
    const id = waiting?.id ?? steps.at(-1)?.nodeId ?? flow.entry;
    if ((waiting || pending) && (event.type === "expire" || minute >= expiresAt)) {
      pending = undefined;
      step(id, "expired", "Messaging window expired.");
      break;
    }
    if (event.type === "click") {
      if (linkSent) {
        clicked = true;
        const suppressed = !!pending;
        if (suppressed) pending = undefined;
        step(id, "click", "Estimated click. This does not open a messaging window." + (suppressed ? " Reminder suppressed." : ""));
      } else step(id, "skip", "A click is not a reply or proof of following.");
    } else if (!waiting) {
      step(id, "skip", "Conversation complete.");
    } else if (waiting.type === "wait" && event.type === "reply") {
      responded = true;
      expiresAt = minute + 24 * 60;
      step(id, "reply", "Qualifying reply received.");
      waiting = advance(nextNode(flow, id, "reply"));
    } else if (waiting.type === "question") {
      if (event.type !== "answered" && event.type !== "skip") {
        step(id, "wait", "Choose an answer or skip the question.");
        continue;
      }
      if (event.type === "answered") {
        const { field, purpose, choices } = waiting;
        if (field === "email" || field === "phone") {
          if (event.choice) throw new InputError("Simulate contact consent without a value.");
        } else {
          const required = flow.nodes.some(n => n.type === "condition" && n.field === field);
          if (event.choice ? !choices?.includes(event.choice) : required)
            throw new InputError("Select one of the question choices.");
          if (event.choice) answers = [{ field, purpose, value: event.choice }, ...answers.filter(a => a.field !== field)];
        }
      }
      expiresAt = minute + 24 * 60;
      step(id, event.type, event.type === "skip" ? "Question skipped." : "Consented answer received.");
      waiting = advance(nextNode(flow, id, event.type));
    } else if (waiting.type === "follow" && event.type === "follow") {
      if (++checks > followCheckLimit) {
        step(id, "skip", "Follow check limit reached.");
        continue;
      }
      const target = nextNode(flow, id, event.state);
      if (waiting.strict && event.state !== "yes") {
        if (event.state === "no" && !prompted.has(id) && target?.type === "message") {
          dm(target, true);
          prompted.add(id);
        }
        if (checks < followCheckLimit) schedule(id, "incompleteFollow");
        else pending = undefined;
        step(id, "wait", (event.state === "no" ? "Not following." : "Follow status unknown.") + " Waiting for verification.");
      } else {
        if (pending?.path === "incompleteFollow") pending = undefined;
        step(id, "follow", "Follow check returned " + event.state + ".");
        checks = 0;
        waiting = advance(target);
      }
    } else {
      step(id, "skip", waiting.type === "delay" ? "Delay still pending." : waiting.type === "wait" ? "A reply is required first." : "A reply cannot verify a follow.");
    }
  }
  if (steps.at(-1)?.type !== "expired") resume(Infinity);
  dispatch(Infinity);
  return { steps, pendingQuestionId: waiting?.type === "question" ? waiting.id : undefined };
}

export async function simulateFlow(accountId: string, scenario: Scenario, draft?: Flow, flowId?: string) {
  if (draft) {
    const [issue] = validateFlow(draft, accountId);
    if (issue) throw new InputError([issue.nodeId, issue.message].filter(Boolean).join(" — "));
    if (draft.scope.type === "permalink") draft = { ...draft, scope: await resolvePermalink(accountId, draft.scope.permalink) };
  }
  const { comment } = scenario;
  const story = draft?.scope.type === "story" ? draft.scope : undefined;
  const event = scenario.storyEvent ?? story?.event;
  const dm = scenario.dmEvent ?? (draft?.scope.type === "share" || draft?.scope.type === "dm" ? draft.scope.type : undefined);
  const ad = scenario.ad ?? (draft?.scope.type === "ad" ? draft.scope : undefined);
  if ((ad && (dm || event || scenario.mediaId)) || (dm && event)) throw new InputError("Choose one incoming event.");
  if (draft?.scope.type === "ad" && ad?.adId !== draft.scope.adId) await verifyAd(accountId, draft.scope.adId);
  const mediaId = ad ? (await verifyAd(accountId, ad.adId)).mediaId : dm === "dm" ? "dm" : event === "mention" ? "mention" : scenario.mediaId ?? story?.storyId ??
    (draft?.scope.type === "media" || draft?.scope.type === "share" ? draft.scope.mediaId : undefined);
  if (!mediaId) throw new InputError("Enter a numeric sample media ID.");
  if (dm === "share") {
    if (!instagramSimulation()) throw new InputError("Share verification is only available in simulation.");
    await verifyInstagramMedia(accountId, mediaId);
  }
  if (event && event !== "mention") await verifyStory(accountId, mediaId);
  const candidates: { id: string; versionId?: string; flow: Flow }[] = await activeCandidates(accountId);
  if (flowId) {
    if (!draft) throw new InputError("Include an edited draft with flowId.");
    const index = candidates.findIndex(c => c.versionId && c.id === flowId);
    if (index >= 0) candidates.splice(index, 1);
    else if (!(await listFlows(accountId, db, flowId)).length)
      throw new InputError("Flow unavailable for this account.");
  }
  if (draft) candidates.unshift({ id: "draft", flow: draft });
  const winner = ad ? matchAd(candidates, ad.event, ad.adId, ad.event === "referral" ? comment.trim() : comment) :
    dm ? matchDM(candidates, comment.trim(), dm === "share" ? mediaId : undefined) :
    event ? matchStory(candidates, event, mediaId, comment) : matchRule(candidates, mediaId, comment);
  const skipped = candidates.filter((item) => item !== winner).map((item) => ({
    id: item.id,
    reason: ad || item.flow.scope.type === "ad"
      ? !ad || item.flow.scope.type !== "ad" || item.flow.scope.event !== ad.event ? "Different event."
      : item.flow.scope.adId !== ad.adId ? "Different ad."
      : ad.event === "referral" && (!comment.trim() || /^(stop|unsubscribe|opt out)$/i.test(comment.trim())) ? "No eligible incoming DM."
      : matchAd([item], ad.event, ad.adId, comment) ? "Newer match takes priority." : triggerDecision(item.flow.trigger, comment).reason
      : dm ? skippedDM(item.flow, dm, comment.trim(), mediaId, winner?.flow)
      : item.flow.scope.type === "share" || item.flow.scope.type === "dm" ? "Different event."
      : item.flow.scope.type === "story" ? (
      item.flow.scope.event !== event ? "Different event."
      : item.flow.scope.storyId && item.flow.scope.storyId !== mediaId ? "Different Story."
      : !triggerDecision(item.flow.trigger, comment).matched ? triggerDecision(item.flow.trigger, comment).reason
      : winner?.flow.scope.type === "story" && winner.flow.scope.storyId && !item.flow.scope.storyId
      ? "Selected Story takes priority." : "Newer match takes priority."
    ) : event ? "Different event." : item.flow.scope.type === "next" ? "Waiting for the next eligible publication."
      : item.flow.scope.type === "media" && item.flow.scope.mediaId !== mediaId
      ? "Different media."
      : !matchRule([item], mediaId, comment) ? triggerDecision(item.flow.trigger, comment).reason
      : winner?.flow.scope.type === "media" && item.flow.scope.type === "profile"
      ? "Media match takes priority." : "Newer match takes priority.",
  }));
  const [account] = await db.select({ name: accounts.name }).from(accounts).where(eq(accounts.id, accountId));
  return {
    simulated: true,
    winner: winner ? {
      id: winner.id, versionId: winner.versionId, scope: winner.flow.scope.type,
      reason: ad ? "Matching ad " + ad.event + "." : dm && winner.flow.trigger.type === "any_comment" ? dm === "share" ? "Matching share." : "Any incoming DM."
        : event && winner.flow.trigger.type === "any_comment"
        ? "Any Story " + event + "." : triggerDecision(winner.flow.trigger, comment).reason,
    } : null,
    skipped,
    ...(winner ? trace(winner.flow, account?.name ?? "", scenario, "rule" in winner) : { steps: [], pendingQuestionId: undefined }),
  };
}
