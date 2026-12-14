import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import { instagramJpegLimit } from "./channels";
import { matchesMediaHeader } from "./media";
import { appOrigin } from "./origin";
import { InputError, open, seal } from "./security";

const lifetime = 300;
const identity = "postdock-r2-upload";
const uuid = z.uuid();
export const r2UploadInput = z.object({
  contentType: z.enum(["image/jpeg", "video/mp4", "video/quicktime"]),
  sizeBytes: z.int().positive().max(100 * 1024 * 1024).describe("Max 8 MB for JPEG and 100 MiB for MP4 or MOV."),
});
const ticketInput = r2UploadInput.extend({
  accountId: uuid,
  id: uuid,
  expiresAt: z.iso.datetime(),
  locationId: z.string().regex(/^[a-f0-9]{64}$/),
});

export class R2StorageLocationError extends InputError {}

const newUpload = Symbol("new upload");

function storage(id: string, expectedLocationId: string | typeof newUpload | undefined) {
  const { AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION, STORAGE_BUCKET } = process.env;
  const endpoint = AWS_ENDPOINT_URL_S3 && appOrigin(AWS_ENDPOINT_URL_S3);
  if (!endpoint || !AWS_ACCESS_KEY_ID || !AWS_SECRET_ACCESS_KEY || !AWS_REGION || !STORAGE_BUCKET)
    throw new InputError("Check the Cloudflare R2 configuration on the Postdock server.");
  if (!uuid.safeParse(id).success) throw new InputError("Invalid media ID.");
  const locationId = createHash("sha256").update(JSON.stringify([endpoint.origin, STORAGE_BUCKET, AWS_REGION])).digest("hex");
  if (expectedLocationId == null)
    throw new R2StorageLocationError("The original R2 storage location is unknown.");
  if (expectedLocationId !== newUpload && expectedLocationId !== locationId)
    throw new R2StorageLocationError("The R2 storage location changed. Restore the original configuration for this upload.");
  const client = new S3Client({
    endpoint: endpoint.origin,
    region: AWS_REGION,
    credentials: { accessKeyId: AWS_ACCESS_KEY_ID, secretAccessKey: AWS_SECRET_ACCESS_KEY },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    maxAttempts: 1,
  });
  return { client, object: { Bucket: STORAGE_BUCKET, Key: "postdock/media/" + id }, locationId };
}

export async function prepareR2Upload(input: z.infer<typeof r2UploadInput> & { accountId: string }) {
  if (input.contentType === "image/jpeg" && input.sizeBytes > instagramJpegLimit)
    throw new InputError("Instagram JPEG images must be 8 MB or smaller.");
  const id = randomUUID();
  const { client, object, locationId } = storage(id, newUpload);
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
    const uploadToken = seal(JSON.stringify({ ...input, id, expiresAt, locationId }), identity);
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
        const { id, expiresAt, contentType, sizeBytes, locationId } = ticket;
        return { id, expiresAt: new Date(expiresAt), contentType, sizeBytes, locationId };
      }
    }
  } catch {
    // Treat invalid and corrupt upload tickets alike.
  }
  throw new InputError("Use an upload token issued for the selected account.");
}

type UploadInspection =
  | { status: "uploaded" }
  | { status: "missing" | "expired" | "invalid" | "permission_denied" | "temporary_error" | "storage_mismatch" | "unavailable"; message: string };

export async function inspectR2Upload(upload: ReturnType<typeof readR2Upload>): Promise<UploadInspection> {
  let connection: ReturnType<typeof storage> | undefined;
  const invalid = (message: string) => ({ status: "invalid" as const, message });
  try {
    connection = storage(upload.id, upload.locationId);
    const { client, object } = connection;
    const head = await client.send(new HeadObjectCommand(object), { abortSignal: AbortSignal.timeout(15000) });
    if (head.ContentLength !== upload.sizeBytes || head.ContentType !== upload.contentType || upload.sizeBytes < 16)
      return invalid("The R2 object does not match the upload's size or content type.");
    const { Body: body, ContentRange: range } = await client.send(
      new GetObjectCommand({ ...object, Range: "bytes=0-15", IfMatch: head.ETag }),
      { abortSignal: AbortSignal.timeout(15000) },
    );
    if (!(body instanceof Readable)) return invalid("Could not verify the uploaded media.");
    try {
      if (range !== `bytes 0-15/${upload.sizeBytes}`)
        return invalid("Could not verify the uploaded file header.");
      const header = Buffer.alloc(16);
      let size = 0;
      for await (const bytes of body) {
        if (bytes.length > header.length - size)
          return invalid("Could not verify the uploaded file header.");
        header.set(bytes, size);
        size += bytes.length;
      }
      if (size !== header.length || !matchesMediaHeader(header, upload.contentType))
        return invalid("The uploaded file does not match the selected media format.");
    } finally {
      body.destroy();
    }
    return { status: "uploaded" };
  } catch (error) {
    if (error instanceof R2StorageLocationError) return { status: "storage_mismatch", message: error.message };
    if (error instanceof InputError) return { status: "unavailable", message: error.message };
    const serviceError = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } } | null;
    if (serviceError?.name === "NoSuchBucket" || serviceError?.Code === "NoSuchBucket")
      return { status: "unavailable", message: "R2 could not find the configured bucket. Check the server's bucket configuration." };
    const code = serviceError?.$metadata?.httpStatusCode;
    if (code === 404) {
      const bucketHint = " If multiple uploads are missing, check the server's bucket configuration.";
      return upload.expiresAt.getTime() <= Date.now()
        ? { status: "expired", message: "Upload not found in R2 and its PUT window has expired. Request a new upload." + bucketHint }
        : { status: "missing", message: "Upload not found in R2. Finish the PUT and check this upload again." + bucketHint };
    }
    if (code === 401 || code === 403) return { status: "permission_denied", message: "R2 denied permission to read this upload. Check the server's bucket credentials." };
    if (code === 412 || code === 416) return invalid("The R2 object changed or has an invalid header. Prepare a new upload.");
    if (code === undefined || code === 408 || code === 429 || code >= 500)
      return { status: "temporary_error", message: "R2 is temporarily unavailable. Check the same upload again before sending another copy." };
    return { status: "unavailable", message: "Could not verify the R2 upload. Check the server's bucket configuration." };
  } finally {
    connection?.client.destroy();
  }
}

export async function verifyR2Upload(upload: ReturnType<typeof readR2Upload>) {
  const inspection = await inspectR2Upload(upload);
  if (inspection.status !== "uploaded") throw new InputError(inspection.message);
}

export async function signR2Media(id: string, locationId?: string) {
  const { client, object } = storage(id, locationId);
  try {
    return await getSignedUrl(client, new GetObjectCommand(object), { expiresIn: 3600 });
  } catch {
    throw new InputError("Could not prepare the R2 media for publishing.");
  } finally {
    client.destroy();
  }
}

export async function deleteR2Media(id: string, locationId?: string) {
  const { client, object } = storage(id, locationId);
  try {
    await client.send(new DeleteObjectCommand(object), { abortSignal: AbortSignal.timeout(15000) });
  } catch {
    throw new InputError("Could not remove the published media from R2.");
  } finally {
    client.destroy();
  }
}
