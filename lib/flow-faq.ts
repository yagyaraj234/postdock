import { createHash } from "node:crypto";
import { and, count, desc, eq, gt, inArray, isNotNull, lte, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { instagramSimulation, requireAccount } from "./accounts";
import { db } from "./db";
import { previewOpener, validateFlow, type Flow } from "./flow";
import type { FlowTransaction, Run } from "./flow-inbound";
import { requireFlowCapabilities } from "./flow-store";
import type { Inbound } from "./flow-dm";
import { flowEvents, flows, flowRuns, flowVersions, posts, type FaqDocument } from "./schema";
import { InputError } from "./security";

const document = z.strictObject({
  question: z.string().trim().min(1).max(100),
  source: z.string().trim().min(1).max(990),
  language: z.string().trim().min(1).max(40),
  tone: z.enum(["direct", "friendly"]),
  expiresAt: z.iso.datetime({ offset: true }),
});

export const faqCommand = z.strictObject({
  accountId: z.uuid().toLowerCase(),
  action: z.enum(["save", "approve", "preview", "list", "pause", "resume"]),
  id: z.uuid().optional(), revision: z.int().positive().optional(),
  requestId: z.uuid().optional(), draft: document.optional(),
  question: z.string().trim().min(1).max(1000).optional(),
});
export type FaqCommand = z.infer<typeof faqCommand>;

function proposal(accountId: string, draft: FaqDocument): Flow {
  const unsafe = /[{}<>@\p{Cc}\p{Cf}]|:\/\/|[\w-]+\.[a-z]{2,}|[a-z\d_-]{24,}|ignore.*instructions|\b(?:token|bearer|password|secret|api[ _-]?key|authorization|private[ _-]?key)\b/iu;
  if ([draft.source, draft.question, draft.language].some(s => unsafe.test(s.normalize("NFKC"))))
    throw new InputError("Use a plain public excerpt without credentials, templates, instructions or links.");
  // The entire reviewed excerpt is quoted verbatim. No retrieval from other documents.
  const text = (draft.tone === "friendly" ? "👋 " : "") + draft.source;
  return {
    version: 1, accountId, scope: { type: "dm" }, entry: "faq",
    trigger: { type: "keywords", keywords: [draft.question] },
    nodes: [{ id: "faq", type: "message", text }], edges: [],
  };
}

function active(tx: FlowTransaction, accountId: string, time: Date) {
  return tx.select({
    id: flows.id, approved: sql<FaqDocument>`${flows.faq}->'approved'`,
    flow: flowVersions.flow, versionId: flowVersions.id,
    eligible: sql<boolean>`${lte(flows.enabledAt, time)}`,
  })
    .from(flows).innerJoin(flowVersions, eq(flowVersions.id, flows.activeVersionId))
    .where(and(eq(flows.accountId, accountId), isNotNull(flows.faq), eq(flows.enabled, true))).for("share", { of: flows });
}

function normalizedQuestion(value: string) {
  return value.trim().normalize("NFC").toLowerCase();
}

function decide(rows: Awaited<ReturnType<typeof active>>, question: string) {
  const matches = rows.filter(row => row.approved && normalizedQuestion(row.approved.question) === normalizedQuestion(question));
  const match = matches.find(m => m.eligible);
  if (!match) return { handoff: "unsupported" } as const;
  if (matches.length > 1) return { handoff: "conflict" } as const;
  const { approved } = match;
  if (!(Date.parse(approved.expiresAt) > Date.now())) return { handoff: "expired" } as const;
  return { match, approved };
}

export async function faqFallback(tx: FlowTransaction, input: Inbound, text: string) {
  if (!instagramSimulation()) return;
  const { accountId, participantId, timestamp } = input;
  const rows = await active(tx, accountId, new Date(timestamp));
  if (!rows.some(row => row.eligible)) return;
  const [busy] = await tx.select({ id: flowRuns.id }).from(flowRuns).where(and(
    eq(flowRuns.accountId, accountId), eq(flowRuns.participantId, participantId),
    inArray(flowRuns.status, ["waiting", "queued"]), gt(flowRuns.expiresAt, new Date()),
  )).limit(1);
  if (busy) return;
  const result = decide(rows, text);
  if (!result.handoff) return { ...result.match, faqId: result.match.id, deadline: Date.parse(result.approved.expiresAt) };
  await handoff(tx, accountId, input.eventId, text, result.handoff);
}

async function handoff(tx: FlowTransaction, accountId: string, eventId: string, text: string, reason: string) {
  const topic = /\b(deadline|expires?|closing)\b/i.test(text) ? "deadline"
    : /\b(apply|application)\b/i.test(text) ? "application"
    : /\b(job|opening|vacanc(y|ies))s?\b/i.test(text) ? "vacancy" : "other";
  await tx.update(flowEvents).set({ kind: "faq_handoff", data: { reason, topic } })
    .where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.eventId, eventId)));
}

export async function conflictingFaq(tx: FlowTransaction, run: Run, flow: Flow, preparing: SQL) {
  if (!run.state.faqId || flow.trigger.type !== "keywords") return false;
  const question = flow.trigger.keywords[0];
  // Pause and revision changes preserve the pinned answer. Another source can still contradict it.
  const rows = await active(tx, run.accountId, new Date());
  if (!rows.some(row => row.id !== run.state.faqId && row.approved &&
    normalizedQuestion(row.approved.question) === normalizedQuestion(question))) return false;
  const updatedAt = new Date();
  await handoff(tx, run.accountId, run.sourceEventId, question, "conflict");
  await tx.update(flowRuns).set({ status: "canceled", updatedAt }).where(eq(flowRuns.id, run.id));
  await tx.update(posts).set({ status: "cancelled", updatedAt, retryAt: null,
    error: "Conflicting FAQ sources. Review in Instagram inbox." }).where(preparing);
  return true;
}

export async function manageFaq(input: FaqCommand) {
  const { accountId, action, draft, requestId, id, revision, question } = faqCommand.parse(input);
  const stale = "Stale FAQ revision. Reload and review.";
  const fields = { id: flows.id, revision: flows.revision };
  const profile = and(eq(flows.accountId, accountId), isNotNull(flows.faq));
  return db.transaction(async tx => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: action === "pause" || action === "list" });
    if (action === "list") {
      const documents = await tx.select({
        ...fields, enabled: flows.enabled, faq: flows.faq, proposal: flows.draft,
        uses: count(flowRuns.id),
      }).from(flows).leftJoin(flowVersions, eq(flows.id, flowVersions.flowId))
        .leftJoin(flowRuns, eq(flowRuns.versionId, flowVersions.id))
        .where(profile).groupBy(flows.id).orderBy(flows.createdAt);
      const unanswered = await tx.select({
        at: sql`${flowEvents.expiresAt} - interval '24 hours'`.mapWith(flowEvents.createdAt),
        reason: sql<string>`${flowEvents.data}->>'reason'`,
        topic: sql<string>`${flowEvents.data}->>'topic'`,
      }).from(flowEvents).where(and(eq(flowEvents.accountId, accountId), eq(flowEvents.kind, "faq_handoff"),
        gt(flowEvents.expiresAt, new Date()))).orderBy(desc(flowEvents.createdAt)).limit(100);
      return {
        documents: documents.map(({ proposal, ...doc }) => ({ ...doc, answer: previewOpener(proposal).dm })),
        unanswered, simulated: instagramSimulation(),
      };
    }
    if (action === "preview") {
      if (!question || id || revision || requestId || draft) throw new InputError("Provide only the preview question.");
      const result = decide(await active(tx, accountId, new Date()), question);
      if (result.handoff) return { handoff: result.handoff };
      const { match, approved } = result;
      return { answer: previewOpener(match.flow).dm, language: approved.language, tone: approved.tone };
    }
    if (question || (action === "save") !== !!draft) throw new InputError("Use draft only when saving.");
    if (draft && !id) {
      if (!requestId || revision) throw new InputError("Create with a fresh request ID.");
      const requestHash = createHash("sha256").update(JSON.stringify([accountId, draft])).digest("hex");
      const [created] = await tx.insert(flows).values({
        accountId, requestId, requestHash, name: "FAQ", draft: proposal(accountId, draft), faq: { draft },
      }).onConflictDoNothing({ target: flows.requestId }).returning(fields);
      if (created) return created;
      const [retry] = await tx.select(fields).from(flows).where(and(profile,
        eq(flows.requestId, requestId), eq(flows.requestHash, requestHash)));
      if (!retry) throw new InputError("Request ID already used.");
      if (retry.revision !== 1) throw new InputError(stale);
      return retry;
    }
    if (!id || !revision || requestId) throw new InputError("Supply the reviewed FAQ id and revision.");
    const target = and(profile, eq(flows.id, id), eq(flows.revision, revision));
    const [current] = await tx.select().from(flows).where(target).for("update");
    if (!current?.faq) throw new InputError(stale);
    const changed = { revision: revision + 1, updatedAt: new Date() };
    if (draft) {
      await tx.update(flows).set({ ...changed, draft: proposal(accountId, draft), faq: { ...current.faq, draft } }).where(target);
    } else if (action === "pause" || action === "resume") {
      const approved = current.faq.approved;
      if (!approved) throw new InputError("Approve a source first.");
      const enabled = action === "resume";
      if (enabled) {
        if (!(Date.parse(approved.expiresAt) > Date.now())) throw new InputError("FAQ expired. Review the source and its expiry.");
        await requireFlowCapabilities(proposal(accountId, approved), tx);
      }
      await tx.update(flows).set({ ...changed, enabled, enabledAt: enabled ? sql`clock_timestamp()` : null }).where(target);
    } else {
      if (!(Date.parse(current.faq.draft.expiresAt) > Date.now())) throw new InputError("FAQ expired. Review the source and its expiry.");
      const [issue] = validateFlow(current.draft, accountId);
      if (issue) throw new InputError(issue.message);
      await requireFlowCapabilities(current.draft, tx);
      const [version] = await tx.insert(flowVersions).values({
        accountId, flowId: id, revision, flow: current.draft,
      }).returning({ id: flowVersions.id });
      const enabled = !current.activeVersionId || current.enabled;
      await tx.update(flows).set({ ...changed, activeVersionId: version.id, enabled,
        enabledAt: enabled ? sql`clock_timestamp()` : null, faq: { ...current.faq, approved: current.faq.draft } }).where(target);
    }
    return { id, revision: changed.revision };
  });
}
