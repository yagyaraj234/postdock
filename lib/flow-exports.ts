import { createHmac } from "node:crypto";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { activeCredential, instagramSimulation, requireAccount } from "./accounts";
import { db } from "./db";
import { audienceFields } from "./flow";
import { reviewedAnswer } from "./flow-audience";
import type { FlowTransaction } from "./flow-inbound";
import { accounts, exportMappings as mappings, formExports as jobs } from "./schema";
import { InputError, open, seal } from "./security";

const uuid = z.uuid().toLowerCase();
const label = z.string().trim().regex(/^[a-zA-Z][a-zA-Z0-9 _-]{0,59}$/, "Use a short name starting with a letter.");
const webhook = "https://hooks.example.test/leads";
function checkTarget({ kind, target }: { kind: string; target: string }) {
  if (kind === "sheet") label.parse(target);
  else if (kind !== "webhook" || target !== webhook)
    throw new InputError("Use the approved HTTPS webhook only. Redirects are disabled.");
}
const scenario = z.enum(["success", "expired", "temporary", "persistent"]);
const submission = { accountId: uuid, mappingId: uuid, submissionId: uuid, scenario };
const command = z.discriminatedUnion("action", [
  z.strictObject({ accountId: uuid, action: z.literal("list") }),
  z.strictObject({ accountId: uuid, action: z.literal("approve"), kind: z.enum(["sheet", "webhook"]), target: z.string().trim().max(200),
    field: audienceFields, column: label, purpose: z.string().trim().min(1).max(180) }),
  z.strictObject({ ...submission, action: z.literal("lead"), reference: z.string().regex(/^[a-f0-9]{64}$/) }),
  z.strictObject({ ...submission, action: z.literal("submit"),
    answer: z.string().trim().min(1).max(254).regex(/^[^\p{Cc}]+$/u), consent: z.boolean() }),
  z.strictObject({ accountId: uuid, action: z.literal("reconnect"), submissionId: uuid, revision: z.int().positive() }),
]);
type Command = z.infer<typeof command>;
type Job = typeof jobs.$inferSelect;

export function exportHistory(accountId: string, tx: Pick<typeof db, "select"> = db) {
  return tx.select({ submissionId: jobs.submissionId, status: jobs.status, attempts: jobs.attempts,
    mappingId: jobs.mappingId, due: jobs.due }).from(jobs).where(eq(jobs.accountId, accountId)).orderBy(desc(jobs.createdAt));
}

function identity({ accountId, submissionId }: Pick<Job, "accountId" | "submissionId">) {
  return and(eq(jobs.accountId, accountId), eq(jobs.submissionId, submissionId));
}

async function simulate(tx: FlowTransaction, request: Extract<Command, { action: "submit" | "lead" }>, previous?: Job) {
  const { accountId, mappingId, submissionId, scenario } = request;
  const [mapping] = await tx.select().from(mappings).where(and(eq(mappings.accountId, accountId), eq(mappings.id, mappingId)));
  if (!mapping) throw new InputError("Review a mapping for this profile.");
  checkTarget(mapping);
  if (request.action === "submit" && !request.consent) throw new InputError("Confirm consent for this field and destination.");
  const answer = request.action === "submit" ? request.answer
    : await reviewedAnswer(tx, accountId, mapping.field, mapping.purpose, request.reference);
  if (mapping.field === "email" && !z.email().safeParse(answer).success ||
      mapping.field === "phone" && !/^\+[1-9]\d{7,14}$/.test(answer))
    throw new InputError("Check the form answer format.");
  const cell = /^[=+@\-＝＋－＠]/.test(answer) ? "'" + answer : answer;
  const row = { [mapping.column]: cell };
  const digest = createHmac("sha256", process.env.ACCOUNT_KEY!)
    .update(JSON.stringify([accountId, mappingId, submissionId, request.action === "lead" ? request.reference : "form", row])).digest("hex");
  const attempts = (previous?.attempts ?? 0) + 1;
  const status = scenario === "expired" && !previous ? "reconnect"
    : scenario === "persistent" || scenario === "temporary" && !previous ? attempts >= 3 ? "exhausted" : "retry"
    : "simulated";
  const due = status === "reconnect" ? new Date(Date.now() + 86400000)
    : status === "retry" ? new Date(Date.now() + 2000 * attempts) : null;
  // Only pending actions need encrypted input. The simulated receipt retains a keyed fingerprint.
  const pending = due ? seal(JSON.stringify(request), "export:" + accountId + ":" + submissionId) : null;
  const result = { status, attempts, due, pending };
  if (previous) {
    if (previous.digest !== digest) throw new InputError("Export mapping changed.");
    await tx.update(jobs).set(result).where(identity(request));
  } else {
    await tx.insert(jobs).values({ accountId, submissionId, mappingId, digest, ...result }).onConflictDoNothing();
  }
  const [job] = await tx.select().from(jobs).where(identity(request));
  if (job.digest !== digest) throw new InputError("Submission ID already used. Review the original export.");
  const receipt = mapping.kind === "webhook" ? "Simulated webhook" : "Simulated row";
  if (job.status !== "simulated") return "";
  return receipt + " · " + mapping.column + (request.action === "submit" ? " = " + cell : "");
}

function cancelExport(tx: FlowTransaction, job: Job) {
  return tx.update(jobs).set({ status: "canceled", pending: null, due: null }).where(identity(job));
}

async function retry(tx: FlowTransaction, job: Job) {
  let input: Command;
  try {
    input = command.parse(JSON.parse(open(job.pending!, "export:" + job.accountId + ":" + job.submissionId)));
    if (input.action !== "submit" && input.action !== "lead") throw new InputError();
  } catch {
    await cancelExport(tx, job);
    return "Export canceled. The pending submission is unreadable.";
  }
  try {
    return await simulate(tx, input, job);
  } catch (error) {
    if (!(error instanceof InputError || error instanceof z.ZodError)) throw error;
    await cancelExport(tx, job);
    return error instanceof InputError ? error.message : "Export canceled. Review the mapping.";
  }
}

export async function scanExports() {
  if (!instagramSimulation()) return;
  const [first] = await db.select({ accountId: jobs.accountId, submissionId: jobs.submissionId, due: jobs.due })
    .from(jobs).where(isNotNull(jobs.due)).orderBy(jobs.due).limit(1);
  if (!first?.due || +first.due > Date.now()) return first?.due;
  await db.transaction(async tx => {
    const [active] = await tx.select({ id: accounts.id }).from(accounts)
      .where(and(eq(accounts.id, first.accountId), activeCredential())).for("share");
    const [job] = await tx.select().from(jobs).where(identity(first)).for("update");
    if (!job?.due || +job.due > Date.now()) return;
    if (active && job.status === "retry" && job.pending && Date.now() - +job.createdAt < 86400000)
      await retry(tx, job);
    else await cancelExport(tx, job);
  });
  return new Date();
}

export async function manageExports(input: Command) {
  if (!instagramSimulation()) throw new InputError("Form exports require an isolated simulation.");
  const request = command.parse(input);
  const { accountId } = request;
  return db.transaction(async tx => {
    await requireAccount(accountId, "instagram", tx);
    let selected: string | undefined;
    let notice = "";
    if (request.action === "approve") {
      const { action, ...mapping } = request;
      checkTarget(mapping);
      const [saved] = await tx.insert(mappings).values(mapping).returning();
      selected = saved.id;
    }
    if (request.action === "submit" || request.action === "lead") notice = await simulate(tx, request);
    if (request.action === "reconnect") {
      const [job] = await tx.select().from(jobs).where(identity(request)).for("update");
      if (!job?.pending || job.status !== "reconnect" || job.attempts !== request.revision || !job.due || +job.due <= Date.now())
        throw new InputError("Export changed or expired. Review again.");
      notice = await retry(tx, job);
    }
    return { selected, notice, history: await exportHistory(accountId, tx),
      mappings: await tx.select().from(mappings).where(eq(mappings.accountId, accountId)) };
  });
}
