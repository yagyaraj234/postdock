import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Channel } from "./channels";

export class InputError extends Error {}
export function equal(a: string, b: string | undefined) {
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return !!b && timingSafeEqual(digest(a), digest(b));
}
function key() {
  const secret = process.env.ACCOUNT_KEY;
  if (!secret || !/^[a-f0-9]{64}$/i.test(secret))
    throw new InputError("Set ACCOUNT_KEY to a 32-byte hex key.");
  return Buffer.from(secret, "hex");
}
export function credentialIdentity(channel: Channel, externalId: string) {
  const access = channel + ":" + externalId;
  return { access, refresh: "refresh:" + access };
}
export function seal(token: string, identity: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(identity));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}
export function open(value: string, identity: string) {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(identity));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString();
}
