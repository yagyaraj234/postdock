import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";

export function betaSecret() {
  const secret = process.env.POSTDOCK_BETA_INVITE_SECRET;
  return secret && /^[a-f0-9]{64}$/.test(secret) ? secret : undefined;
}

export function betaEmail(value: string) {
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
}

export function betaInviteEmail(value: string) {
  const email = betaEmail(value);
  if (!email || !z.regexes.html5Email.test(email)) return;
  return email === betaEmail(process.env.OWNER_EMAIL ?? "") ? undefined : email;
}

export type BetaCodePurpose = "invite" | "reset";

export function betaCodeHash(secret: string, purpose: BetaCodePurpose, email: string, code: string) {
  return createHmac("sha256", secret).update(JSON.stringify(["beta", purpose, email, code])).digest("hex");
}

export function validPassword(password: string) {
  return password.length >= 12 && password.length <= 256;
}

function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function passwordHash(password: string) {
  const salt = randomBytes(16);
  return salt.toString("hex") + "." + (await derive(password, salt)).toString("hex");
}

export async function verifyPassword(password: string, stored?: string) {
  const valid = stored && /^[a-f0-9]{32}\.[a-f0-9]{128}$/.test(stored);
  const [salt, expected] = valid ? stored!.split(".") : ["0".repeat(32), "0".repeat(128)];
  const actual = await derive(password, Buffer.from(salt, "hex"));
  const matches = timingSafeEqual(actual, Buffer.from(expected, "hex"));
  return Boolean(valid && matches);
}

export function sessionToken() { return randomBytes(32).toString("hex"); }
export function tokenHash(token: string) { return createHash("sha256").update(token).digest("hex"); }
export function validToken(token: string | undefined): token is string {
  return Boolean(token && /^[a-f0-9]{64}$/.test(token));
}
