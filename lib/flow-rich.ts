import sharp from "sharp";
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

function video(file: Buffer) {
  function box(data: Buffer, name: string): Buffer | undefined {
    for (let i = 0; i + 8 <= data.length;) {
      const size = data.readUInt32BE(i);
      if (size < 8 || i + size > data.length) return;
      if (data.toString("latin1", i + 4, i + 8) === name) return data.subarray(i + 8, i + size);
      i += size;
    }
  }
  const movie = box(file, "moov");
  const track = movie && box(movie, "trak");
  const media = track && box(track, "mdia");
  return media && box(media, "hdlr")?.toString("latin1", 8, 12) === "vide" &&
    box(media, "minf")?.includes("stsd") && box(file, "mdat")?.length;
}

function format(file: Buffer) {
  if (file.length < 16) return;
  if (matchesMediaHeader(file, "image/png")) return "image/png";
  if (matchesMediaHeader(file, "image/jpeg")) return "image/jpeg";
  if (file.toString("latin1", 0, 5) === "%PDF-") {
    const pdf = file.toString("latin1");
    const offset = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.slice(-1024))?.[1];
    if (offset && pdf.startsWith("xref", Number(offset)) && /\/Type\s*\/Catalog\b/.test(pdf)
      && /\/Type\s*\/Page\b/.test(pdf) && /\/Root\s+\d+\s+\d+\s+R/.test(pdf.slice(Number(offset)))) return "application/pdf";
  }
  if (matchesMediaHeader(file, "video/mp4") && video(file)) return "video/mp4";
  if (file.length > 44 && file.toString("latin1", 0, 4) === "RIFF" && file.readUInt32LE(4) === file.length - 8 &&
      file.toString("latin1", 8, 16) === "WAVEfmt " && file.readUInt32LE(16) === 16 && file.readUInt16LE(20) === 1) {
    const frame = file.readUInt16LE(22) * file.readUInt16LE(34) / 8;
    const rate = file.readUInt32LE(24);
    if (frame && rate && file.readUInt16LE(32) === frame && file.readUInt32LE(28) === rate * frame &&
        file.toString("latin1", 36, 40) === "data" && file.readUInt32LE(40) === file.length - 44 &&
        (file.length - 44) % frame === 0) return "audio/wav";
  }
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
  if (!mime || mime !== req.headers.get("content-type") ||
      (mime.startsWith("image/") && !await sharp(file, { limitInputPixels: 25000000 }).resize(1).toBuffer().catch(() => null)))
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

export async function previewAsset(accountId: string, assetId: string) {
  if (!assetSchema.safeParse(assetId).success) return new Response(null, { status: 404 });
  const type = assetId.split(".")[1] as Asset["type"];
  const file = await loadAsset(accountId, "Preview", { assetId, type }).catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  return new Response(file, { headers: {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": "attachment",
    "Content-Type": type === "pdf" ? "application/octet-stream" : format(file)!,
  } });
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
  try {
    await requireInstagramCapabilities(flow.accountId, ["media"], tx);
  } catch (error) {
    if (error instanceof InputError) throw new InputError(rich[0].id + " — " + error.message);
    throw error;
  }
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
