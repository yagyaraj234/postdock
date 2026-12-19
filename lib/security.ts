import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Channel } from "./channels";
import { z } from "zod";
import { appOrigin } from "./origin";
import { authIpAddressOptions, authTrustedProxies } from "./auth-ip";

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
export function validateConfig() {
  const {
    APP_URL,
    DATABASE_URL,
    OWNER_EMAIL,
    OWNER_PASSWORD,
    SESSION_SECRET,
    BETTER_AUTH_SECRET,
    PUBLIC_SIGNUP_ENABLED,
    RESEND_API_KEY,
    MCP_TOKEN,
  } = process.env;
  const origin = APP_URL ? appOrigin(APP_URL) : null;
  if (!APP_URL || origin?.origin !== APP_URL)
    throw Error("Set APP_URL to a canonical HTTPS or loopback origin without a trailing slash.");
  if (!DATABASE_URL || !/^postgres(ql)?:\/\/\S/i.test(DATABASE_URL) || !URL.canParse(DATABASE_URL))
    throw Error("Set DATABASE_URL to a Postgres URL.");
  if (!z.email().safeParse(OWNER_EMAIL).success) throw Error("Set a valid OWNER_EMAIL.");
  if (!OWNER_PASSWORD || OWNER_PASSWORD.trim().length < 16)
    throw Error("Set OWNER_PASSWORD to at least 16 characters.");
  if (!SESSION_SECRET || SESSION_SECRET.trim().length < 32)
    throw Error("Set SESSION_SECRET to at least 32 characters.");
  if (BETTER_AUTH_SECRET && BETTER_AUTH_SECRET.trim().length < 32)
    throw Error("Set BETTER_AUTH_SECRET to at least 32 characters or leave it empty to use SESSION_SECRET during migration.");
  if (PUBLIC_SIGNUP_ENABLED !== undefined && !["0", "1"].includes(PUBLIC_SIGNUP_ENABLED))
    throw Error("Set PUBLIC_SIGNUP_ENABLED to 0 or 1.");
  authIpAddressOptions();
  if (PUBLIC_SIGNUP_ENABLED === "1" && !RESEND_API_KEY?.trim())
    throw Error("Set RESEND_API_KEY before enabling public signup.");
  const loopback = origin && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if ((PUBLIC_SIGNUP_ENABLED === "1" || (origin && !loopback)) && authTrustedProxies().length === 0)
    throw Error("Set AUTH_TRUSTED_PROXIES to the reverse-proxy IPs for a remote deployment or public signup.");
  if (!MCP_TOKEN || MCP_TOKEN.trim().length < 32)
    throw Error("Set MCP_TOKEN to at least 32 characters.");
  key();
}
export function sealUsingKey(token: string, identity: string, keyMaterial: Buffer) {
  if (keyMaterial.length !== 32) throw new InputError("Credential encryption keys must be 32 bytes.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyMaterial, iv);
  cipher.setAAD(Buffer.from(identity));
  const body = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}
export function openUsingKey(value: string, identity: string, keyMaterial: Buffer) {
  if (keyMaterial.length !== 32) throw new InputError("Credential encryption keys must be 32 bytes.");
  const data = Buffer.from(value, "base64");
  if (data.length < 29) throw new InputError("Invalid sealed credential.");
  const decipher = createDecipheriv("aes-256-gcm", keyMaterial, data.subarray(0, 12));
  decipher.setAAD(Buffer.from(identity));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString();
}
export function seal(token: string, identity: string) {
  return sealUsingKey(token, identity, key());
}
export function open(value: string, identity: string) {
  return openUsingKey(value, identity, key());
}
