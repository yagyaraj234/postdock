import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import { matchesMediaHeader } from "./media";
import { appOrigin } from "./origin";
import { InputError, open, seal } from "./security";

const lifetime = 300;
const identity = "postdock-r2-upload";
const maxImageSize = 8_000_000;
const uuid = z.uuid();
export const r2UploadInput = z.object({
  contentType: z.enum(["image/jpeg", "video/mp4", "video/quicktime"]),
  sizeBytes: z.int().positive().max(100 * 1024 * 1024).describe("Max 8 MB for JPEG and 100 MiB for MP4 or MOV."),
});
const ticketInput = r2UploadInput.extend({
  accountId: uuid,
  id: uuid,
  expiresAt: z.iso.datetime(),
});

function storage(id: string) {
  const { AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, STORAGE_BUCKET } = process.env;
  const endpoint = AWS_ENDPOINT_URL_S3 && appOrigin(AWS_ENDPOINT_URL_S3);
  if (!endpoint || !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !AWS_REGION || !STORAGE_BUCKET)
    throw new InputError("Check the Cloudflare R2 configuration on the Postdock server.");
  if (!uuid.safeParse(id).success) throw new InputError("Invalid media ID.");
  const client = new S3Client({
    endpoint: endpoint.origin,
    region: AWS_REGION,
    credentials: { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 1,
  });
  return { client, object: { Bucket: STORAGE_BUCKET, Key: "postdock/media/" + id } };
}

export async function prepareR2Upload(input: z.infer<typeof r2UploadInput> & { accountId: string }) {
  if (input.contentType === "image/jpeg" && input.sizeBytes > maxImageSize)
    throw new InputError("Instagram JPEG images must be 8 MB or smaller.");
  const id = randomUUID();
  const { client, object } = storage(id);
  const signingDate = new Date(Math.floor(Date.now() / 1000) * 1000);
  const expiresAt = new Date(+signingDate + lifetime * 1000).toISOString();
  const uploadHeaders = {
    "Content-Type": input.contentType,
    "Content-Length": String(input.sizeBytes),
    "If-None-Match": "*",
  };
  const command = new PutObjectCommand({
    ...object,
    ContentType: input.contentType,
    ContentLength: input.sizeBytes,
    IfNoneMatch: "*",
  });
  try {
    const uploadUrl = await getSignedUrl(client, command, {
      expiresIn: lifetime,
      signingDate,
      signableHeaders: new Set(Object.keys(uploadHeaders).map((header) => header.toLowerCase())),
    });
    const uploadToken = seal(JSON.stringify({ ...input, id, expiresAt }), identity);
    return { uploadUrl, uploadHeaders, uploadToken, expiresAt };
  } catch {
    throw new InputError("Could not prepare the R2 upload. Check the Cloudflare R2 configuration.");
  } finally {
    client.destroy();
  }
}

export function readR2Upload(token: string, accountId: string) {
  try {
    if (token.length <= 1024) {
      const ticket = ticketInput.parse(JSON.parse(open(token, identity)));
      if (ticket.accountId === accountId) {
        const { id, expiresAt, contentType, sizeBytes } = ticket;
        return { id, expiresAt: new Date(expiresAt), contentType, sizeBytes };
      }
    }
  } catch {
    // Treat invalid and corrupt upload tickets alike.
  }
  throw new InputError("Use an upload token issued for the selected account.");
}

export async function verifyR2Upload(upload: ReturnType<typeof readR2Upload>) {
  const { client, object } = storage(upload.id);
  try {
    const head = await client.send(new HeadObjectCommand(object), { abortSignal: AbortSignal.timeout(15000) });
    if (head.ContentLength !== upload.sizeBytes || head.ContentType !== upload.contentType || upload.sizeBytes < 16)
      throw new InputError("The R2 object does not match the upload's size or content type.");
    const { Body: body, ContentRange: range } = await client.send(
      new GetObjectCommand({ ...object, Range: "bytes=0-15", IfMatch: head.ETag }),
      { abortSignal: AbortSignal.timeout(15000) },
    );
    if (!(body instanceof Readable)) throw new InputError("Could not verify the uploaded media.");
    try {
      if (range !== `bytes 0-15/${upload.sizeBytes}`)
        throw new InputError("Could not verify the uploaded file header.");
      const header = Buffer.alloc(16);
      let size = 0;
      for await (const bytes of body) {
        if (bytes.length > header.length - size)
          throw new InputError("Could not verify the uploaded file header.");
        header.set(bytes, size);
        size += bytes.length;
      }
      if (size !== header.length || !matchesMediaHeader(header, upload.contentType))
        throw new InputError("The uploaded file does not match the selected media format.");
    } finally {
      body.destroy();
    }
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError("Could not verify the R2 upload. Finish uploading the file and retry.");
  } finally {
    client.destroy();
  }
}

export async function signR2Media(id: string) {
  const { client, object } = storage(id);
  try {
    return await getSignedUrl(client, new GetObjectCommand(object), { expiresIn: 3600 });
  } catch {
    throw new InputError("Could not prepare the R2 media for publishing.");
  } finally {
    client.destroy();
  }
}

export async function deleteR2Media(id: string) {
  const { client, object } = storage(id);
  try {
    await client.send(new DeleteObjectCommand(object), { abortSignal: AbortSignal.timeout(15000) });
  } catch {
    throw new InputError("Could not remove the published media from R2.");
  } finally {
    client.destroy();
  }
}
