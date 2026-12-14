import { randomBytes } from "node:crypto";
import { openAsBlob } from "node:fs";
import { lstat, mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { instagramJpegLimit } from "./channels";
import { InputError } from "./security";

const types = { jpg: "image/jpeg", png: "image/png", mp4: "video/mp4", mov: "video/quicktime" };
const max = 100 * 1024 * 1024;
const directory = () => process.env.MEDIA_DIR || ".postdock-media";
const url = (id: string) => process.env.APP_URL + "/api/media/" + id;
function mediaType(id: string) {
  const ext = /^\d{13}-[a-f0-9]{48}\.(jpg|png|mp4|mov)$/.exec(id)?.[1];
  return ext && types[ext as keyof typeof types];
}

export async function checkReelCover(url: string) {
  const { origin, pathname, username, password } = new URL(url);
  if (username || password) throw new InputError("Use a cover URL without credentials.");
  if (origin !== process.env.APP_URL || !pathname.startsWith("/api/media/")) return;
  const id = pathname.slice("/api/media/".length);
  const file = mediaType(id) === types.jpg && await lstat(join(/* turbopackIgnore: true */ directory(), id)).catch(() => null);
  if (!file || !file.isFile() || file.size > instagramJpegLimit)
    throw new InputError("Choose an uploaded JPEG cover up to 8 MB.");
}

export function matchesMediaHeader(header: Buffer, type: string) {
  if (type === types.png) return header.toString("hex", 0, 8) === "89504e470d0a1a0a";
  if (type === types.jpg) return header.toString("hex", 0, 3) === "ffd8ff";
  if (header.toString("latin1", 4, 8) !== "ftyp") return false;
  const brand = header.toString("latin1", 8, 12);
  return type === types.mov
    ? brand === "qt  "
    : /^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash)$/.test(brand);
}

const tooLarge = () => new Response("Choose a file up to 100 MiB.", { status: 413 });

export async function uploadMedia(req: Request) {
  const type = req.headers.get("content-type");
  const ext = Object.entries(types).find(([, mime]) => type === mime)?.[0];
  if (!ext || !type || !req.body)
    return new Response("Use JPEG, PNG, MP4 or MOV.", { status: 415 });
  if (Number(req.headers.get("content-length")) > max) return tooLarge();
  const id = Date.now() + "-" + randomBytes(24).toString("hex") + "." + ext;
  const path = join(/* turbopackIgnore: true */ directory(), id);
  const tmp = path + ".part";
  const reader = req.body.getReader();
  const header = Buffer.alloc(16);
  let size = 0;
  async function* chunks() {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (size < header.length) header.set(value.subarray(0, header.length - size), size);
      size += value.length;
      if (size > max) return;
      yield value;
    }
  }
  try {
    await mkdir(directory(), { recursive: true, mode: 0o700 });
    await writeFile(tmp, chunks(), { flag: "wx", mode: 0o600 });
    if (size > max) return tooLarge();
    if (size < header.length || !matchesMediaHeader(header, type))
      return new Response("The file contents do not match the selected format.", { status: 415 });
    await rename(tmp, path);
    return Response.json({ url: url(id) }, { status: 201 });
  } catch {
    return new Response("Upload failed. Check the storage volume and try again.", { status: 500 });
  } finally {
    await reader.cancel().catch(() => {});
    await rm(tmp, { force: true }).catch(() => {});
  }
}

export async function listMedia(req: Request) {
  const params = new URL(req.url).searchParams;
  const kind = params.get("kind");
  const offset = Number(params.get("offset") ?? 0);
  if ((kind !== "image" && kind !== "video" && kind !== "jpeg") || !Number.isSafeInteger(offset) || offset < 0)
    return new Response("Invalid library filter.", { status: 400 });
  try {
    await mkdir(directory(), { recursive: true, mode: 0o700 });
    const names = (await readdir(/* turbopackIgnore: true */ directory(), { withFileTypes: true }))
      .filter((entry) => entry.isFile() && (kind === "jpeg"
        ? mediaType(entry.name) === types.jpg : mediaType(entry.name)?.startsWith(kind)))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    const items = names.slice(offset, offset + 12).map((id) => ({
      url: url(id),
      uploaded: Number(id.slice(0, 13)),
    }));
    return Response.json(
      { items, total: names.length },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return new Response("Media unavailable. Check the storage volume and try again.", {
      status: 500,
    });
  }
}

export async function serveMedia(req: Request, id: string) {
  const type = mediaType(id);
  if (!type) return new Response(null, { status: 404 });
  const path = join(/* turbopackIgnore: true */ directory(), id);
  try {
    if (!(await lstat(path)).isFile()) return new Response(null, { status: 404 });
    const file = await openAsBlob(path);
    const headers = new Headers({
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    const range = req.headers.get("range");
    let data = file;
    if (range && req.method === "GET") {
      const parts = /^bytes=(\d*)-(\d*)$/.exec(range);
      const [, from, to] = parts ?? [];
      const start = from ? Number(from) : Math.max(0, file.size - Number(to));
      const end = to && from ? Math.min(file.size - 1, Number(to)) : file.size - 1;
      if (!parts || start > end) {
        headers.set("Content-Range", "bytes */" + file.size);
        return new Response(null, { status: 416, headers });
      }
      headers.set("Content-Range", "bytes " + start + "-" + end + "/" + file.size);
      data = file.slice(start, end + 1);
    }
    headers.set("Content-Length", String(data.size));
    return new Response(req.method === "HEAD" ? null : data, {
      status: headers.has("Content-Range") ? 206 : 200,
      headers,
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
