import { cookies } from "next/headers";
import { createHmac } from "node:crypto";
import { equal } from "./security";

const name = "postline";
const life = 7 * 86400;
function sign(exp: string) {
  const { OWNER_EMAIL, OWNER_PASSWORD, SESSION_SECRET } = process.env;
  if (
    !OWNER_EMAIL ||
    !OWNER_PASSWORD ||
    OWNER_PASSWORD.length < 16 ||
    !SESSION_SECRET ||
    SESSION_SECRET.length < 32
  )
    return;
  return createHmac("sha256", SESSION_SECRET)
    .update(JSON.stringify([exp, OWNER_EMAIL, OWNER_PASSWORD]))
    .digest("hex");
}
export async function signedIn() {
  const [exp, mac] = ((await cookies()).get(name)?.value ?? "").split(".");
  return Number(exp) > Date.now() && !!mac && equal(mac, sign(exp));
}
let attempts = 0,
  reset = 0;
export async function login(email: string, password: string) {
  if (Date.now() > reset) {
    attempts = 0;
    reset = Date.now() + 60000;
  }
  if (++attempts > 15) return "Too many attempts. Try again in a minute.";
  const exp = String(Date.now() + life * 1000);
  const mac = sign(exp);
  if (
    !mac ||
    !equal(password, process.env.OWNER_PASSWORD) ||
    !equal(email.trim().toLowerCase(), process.env.OWNER_EMAIL?.toLowerCase())
  )
    return "Check your email and password.";
  attempts = 0;
  (await cookies()).set(name, exp + "." + mac, {
    sameSite: "lax",
    secure: process.env.APP_URL?.startsWith("https://"),
    httpOnly: true,
    maxAge: life,
    path: "/",
  });
}
export async function logout() {
  (await cookies()).delete(name);
}
