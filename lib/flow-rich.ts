import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { instagramSimulation, requireInstagramCapabilities } from "./accounts";
import { db } from "./db";
import { assetId as assetSchema, type Flow, type FlowNode } from "./flow";
import { matchesMediaHeader } from "./media";
import { eq, sql } from "drizzle-orm";
import { flows, flowVersions, type Post } from "./schema";
import { InputError } from "./security";

type Message = Extract<FlowNode, { type: "message" }>;
type Asset = Exclude<NonNullable<Message["rich"]>, { type: "cards" }>;
export type RichPost = Post & {
  richMessage?: { text: string; cards?: Message["links"]; attachment?: { type: Asset["type"]; data: string } };
  richLinks?: Message["links"];
};
const lifetime = 30 * 86400000;
const maxBytes = 8 * 1024 * 1024;
const directory = (accountId: string) => join(/* turbopackIgnore: true */ process.env.MEDIA_DIR || ".postdock-media", "flows", accountId);

function format(file: Buffer) {
  if (file.length < 16) return;
  if (matchesMediaHeader(file, "image/png") && file.includes("IHDR") && file.includes("IEND")) return "image/png";
  if (matchesMediaHeader(file, "image/jpeg") && file.readUInt16BE(file.length - 2) === 0xffd9) return "image/jpeg";
  if (file.toString("latin1", 0, 5) === "%PDF-" && file.subarray(-1024).includes("%%EOF")) return "application/pdf";
  if (matchesMediaHeader(file, "video/mp4") && file.includes("mdat") && file.includes("moov")) return "video/mp4";
  if (file.length > 44 && file.toString("latin1", 0, 4) === "RIFF" && file.readUInt32LE(4) === file.length - 8 &&
      file.toString("latin1", 8, 16) === "WAVEfmt " && file.includes("data")) return "audio/wav";
}

const kind = (mime: string) => mime === "application/pdf" ? "pdf" : mime.split("/")[0];

async function library(accountId: string, cleanup: boolean) {
  const folder = directory(accountId);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const items = [];
  for (const name of (await readdir(folder)).sort().reverse()) {
    if (!assetSchema.safeParse(name).success) continue;
    if (Number(name.slice(0, 13)) + lifetime <= Date.now()) {
      if (!cleanup) continue;
      const contains = JSON.stringify({ nodes: [{ rich: { assetId: name } }] });
      const [reference] = await db.select({ id: flows.id }).from(flows).where(
        sql`${eq(flows.accountId, accountId)} and ${flows.draft} @> ${contains}::jsonb`,
      ).unionAll(db.select({ id: flowVersions.id }).from(flowVersions).where(
        sql`${eq(flowVersions.accountId, accountId)} and ${flowVersions.flow} @> ${contains}::jsonb`,
      )).limit(1);
      if (!reference) await rm(join(folder, name), { force: true });
    } else items.push({ assetId: name, type: name.split(".")[1] });
  }
  return items;
}

export async function listAssets(accountId: string) {
  return Response.json(await library(accountId, false), { headers: { "Cache-Control": "private, no-store" } });
}

function digest(accountId: string, file: Buffer) {
  return createHash("sha256").update(accountId).update(file).digest("hex");
}

export async function uploadAsset(req: Request, accountId: string) {
  const tooLarge = () => new Response("Select a file up to 8 MiB.", { status: 413 });
  if (!req.body || Number(req.headers.get("content-length")) > maxBytes) return tooLarge();
  let size = 0;
  const chunks = [];
  const reader = req.body.getReader();
  while (true) {
    const { value: chunk, done } = await reader.read();
    if (done) break;
    size += chunk.length;
    if (size > maxBytes) {
      await reader.cancel();
      return tooLarge();
    }
    chunks.push(chunk);
  }
  const file = Buffer.concat(chunks);
  const mime = format(file);
  if (!mime || mime !== req.headers.get("content-type"))
    return new Response("Choose a valid JPEG, PNG, WAV, MP4 or PDF.", { status: 415 });
  const type = kind(mime);
  const assetId = Date.now() + "-" + digest(accountId, file) + "." + type;
  await library(accountId, true);
  await writeFile(join(directory(accountId), assetId), file, { flag: "wx", mode: 0o600 });
  return Response.json({ type, assetId }, { status: 201 });
}

async function loadAsset(accountId: string, nodeId: string, asset: Asset) {
  if (!asset.assetId) throw new InputError(nodeId + " — Choose a private upload.");
  const path = join(directory(accountId), asset.assetId);
  const stat = await lstat(path).catch(() => null);
  if (!stat?.isFile()) throw new InputError(nodeId + " — Choose an upload from this profile.");
  if (stat.size > maxBytes) throw new InputError(nodeId + " — Select a file up to 8 MiB.");
  if (Math.min(stat.mtimeMs, Number(asset.assetId.slice(0, 13))) + lifetime <= Date.now())
    throw new InputError(nodeId + " — This upload has expired. Upload it again.");
  const file = await readFile(path).catch(() => null);
  const mime = file && format(file);
  if (!file || !mime || kind(mime) !== asset.type || digest(accountId, file) !== asset.assetId.slice(14, 78))
    throw new InputError(nodeId + " — Select valid media uploaded for this profile.");
  return file;
}

export async function checkDraftMedia(flow: Flow) {
  for (const node of flow.nodes) {
    if (node.type !== "message" || !node.rich || node.rich.type === "cards" || !node.rich.assetId) continue;
    const file = await lstat(join(directory(flow.accountId), node.rich.assetId)).catch(() => null);
    if (!file?.isFile()) throw new InputError(node.id + " — Choose an upload from this profile.");
  }
}

export async function requireRichMedia(flow: Flow, tx: Pick<typeof db, "select">) {
  const rich = flow.nodes.filter((n): n is Message => n.type === "message" && !!n.rich);
  if (!rich.length) return;
  if (!instagramSimulation()) throw new InputError(rich[0].id + " — Rich delivery is simulation only.");
  await requireInstagramCapabilities(flow.accountId, ["media"], tx);
  for (const { id, rich: asset } of rich)
    if (asset && asset.type !== "cards") await loadAsset(flow.accountId, id, asset);
}

export async function prepareRichMessage(post: RichPost, flow: Flow) {
  const node = flow.nodes.find(n => n.id === post.nodeId);
  if (node?.type !== "message" || !node.rich) return;
  if (!instagramSimulation() || node.id === flow.entry) throw new InputError("Rich messages require a simulated reply.");
  const { text, rich } = node;
  post.richMessage = rich.type === "cards" ? { text, cards: node.links } :
    { text, attachment: { type: rich.type, data: (await loadAsset(flow.accountId, node.id, rich)).toString("base64") } };
}
