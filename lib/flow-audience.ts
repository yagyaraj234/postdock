import { createHash, createHmac } from "node:crypto";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "./db";
import { requireAccount } from "./accounts";
import { audienceFields, type Question } from "./flow";
import type { FlowTransaction, Run } from "./flow-inbound";
import { audienceAnswers as answers, audienceSegments as segments } from "./schema";
import { InputError, open, seal } from "./security";

type Identity = Pick<Run, "accountId" | "participantId">;
function binding({ accountId, participantId }: Identity, field: string, purpose: string) {
  return ["answer", accountId, participantId, field, purpose].join(":");
}

function contact({ accountId, participantId }: Identity) {
  return and(eq(answers.accountId, accountId), eq(answers.participantId, participantId));
}

export function eraseAnswers(tx: FlowTransaction, identity: Identity) {
  return tx.delete(answers).where(contact(identity));
}

export async function knownAnswer(tx: FlowTransaction, accountId: string, participantId: string, field: string, purpose: string) {
  const identity = { accountId, participantId };
  const [row] = await tx.select().from(answers).where(and(contact(identity), eq(answers.field, field),
    eq(answers.purpose, purpose), eq(answers.pending, ""), gt(answers.expiresAt, new Date())));
  if (row) return open(row.value, binding(identity, field, purpose));
}

function validValue({ field, choices }: Question, value: string) {
  if (field === "email") return value.length <= 254 && z.email().safeParse(value).success;
  if (field === "phone") return /^\+[1-9]\d{7,14}$/.test(value);
  return choices?.includes(value);
}

// A reply can race the question's receipt. Never put answer text in events or run state.
export async function stageAnswer(tx: FlowTransaction, run: Run, node: Question, eventId: string, text: string) {
  const { field, purpose } = node;
  const candidate = /^YES\s+(.+)$/i.exec(text)?.[1];
  const value = candidate && validValue(node, candidate) ? seal(candidate, binding(run, field, purpose))
    : /^skip$/i.test(text) ? "skip" : "invalid";
  await tx.insert(answers).values({
    accountId: run.accountId, participantId: run.participantId, field, purpose, pending: eventId, value,
    expiresAt: run.expiresAt,
  });
}

export async function acceptAnswer(tx: FlowTransaction, run: Run, node: Question, eventId: string) {
  const [row] = await tx.delete(answers).where(and(contact(run), eq(answers.field, node.field),
    eq(answers.pending, eventId), gt(answers.expiresAt, new Date()))).returning();
  if (!row || row.value === "skip") return "skip";
  if (row.value === "invalid") return "retry";
  const accepted = { ...row, pending: "", expiresAt: new Date(+row.createdAt + 30 * 86400000) };
  await tx.insert(answers).values(accepted).onConflictDoUpdate({
    target: [answers.accountId, answers.participantId, answers.field, answers.pending], set: accepted,
  });
  return "answered";
}

export async function purgeExpiredAnswers() {
  const [row] = await db.select({ expiry: answers.expiresAt }).from(answers).orderBy(answers.expiresAt).limit(1);
  if (row && +row.expiry <= Date.now()) await db.delete(answers).where(lte(answers.expiresAt, new Date()));
  return row?.expiry;
}

export const audienceCommand = z.strictObject({
  accountId: z.uuid().toLowerCase(),
  action: z.enum(["count", "list", "save"]),
  name: z.string().trim().min(1).max(60).optional(),
  value: z.string().trim().min(1).max(40).optional(),
  segmentId: z.uuid().optional(),
  field: audienceFields.optional(),
});

export async function manageAudience(input: z.infer<typeof audienceCommand>) {
  const { accountId, action, field, segmentId, name, value } = audienceCommand.parse(input);
  return db.transaction(async tx => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    if (action === "list") return { segments: await tx.select({
      id: segments.id, name: segments.name, field: segments.field,
    }).from(segments).where(eq(segments.accountId, accountId)).orderBy(segments.name) };
    if (segmentId) {
      if (action !== "count" || field || value || name) throw new InputError("Count a saved segment by ID only.");
      return { count: (await audienceMembers(tx, accountId, segmentId)).length };
    }
    if (!field) throw new InputError("Select a field.");
    if (value && (field === "email" || field === "phone"))
      throw new InputError("Filter contact details by field presence only.");
    if (action === "save") {
      if (!name) throw new InputError("Name the segment.");
      const [saved] = await tx.insert(segments).values({ accountId, field, value, name })
        .onConflictDoNothing().returning({ segmentId: segments.id });
      if (!saved) throw new InputError("Choose a different segment name.");
      return saved;
    }
    return { count: (await matchingAnswers(tx, accountId, field, value)).length };
  });
}

async function matchingAnswers(tx: FlowTransaction, accountId: string, field: string, value?: string | null) {
  const rows = await tx.select().from(answers).where(and(eq(answers.accountId, accountId),
    eq(answers.field, field), eq(answers.pending, ""), gt(answers.expiresAt, new Date())));
  return value ? rows.filter(row => open(row.value, binding(row, field, row.purpose)) === value) : rows;
}

export async function audienceMembers(tx: FlowTransaction, accountId: string, segmentId: string) {
  const [segment] = await tx.select().from(segments).where(and(eq(segments.accountId, accountId), eq(segments.id, segmentId)));
  if (!segment) throw new InputError("Segment unavailable for this account.");
  return (await matchingAnswers(tx, accountId, segment.field, segment.value)).map(row => row.participantId);
}

export function contactLabel(accountId: string, participantId: string) {
  return "Contact " + createHmac("sha256", process.env.ACCOUNT_KEY!)
    .update("contact:" + accountId + ":" + participantId).digest("hex").slice(0, 16);
}

export async function reviewAnswers(accountId: string, field: Question["field"], value?: string) {
  return db.transaction(async tx => {
    await requireAccount(accountId, "instagram", tx, { allowInactive: true });
    const rows = await matchingAnswers(tx, accountId, field, value);
    return rows.map(row => ({
      exportRef: createHash("sha256").update(row.value).digest("hex"),
      value: open(row.value, binding(row, field, row.purpose)),
      purpose: row.purpose, expiresAt: row.expiresAt,
      label: contactLabel(accountId, row.participantId),
      reference: seal(row.value, "erase:" + accountId),
    }));
  });
}

// Retry by fingerprint of the randomized ciphertext. Never copy a lead into the pending job.
export async function reviewedAnswer(tx: FlowTransaction, accountId: string, field: string, purpose: string, reference: string) {
  const [row] = await tx.select().from(answers).where(and(eq(answers.accountId, accountId), eq(answers.field, field),
    eq(answers.purpose, purpose), eq(answers.pending, ""), gt(answers.expiresAt, new Date()),
    sql`encode(sha256(convert_to(${answers.value}, 'UTF8')), 'hex') = ${reference}`,
  )).for("share");
  if (!row) throw new InputError("Review the current answer and match its field and purpose.");
  try {
    return open(row.value, binding(row, field, purpose));
  } catch {
    throw new InputError("Review the current answer and match its field and purpose.");
  }
}
