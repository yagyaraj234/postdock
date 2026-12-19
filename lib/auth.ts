import { cookies } from "next/headers";
import { createHmac, randomUUID } from "node:crypto";
import { equal } from "./security";
import { appOrigin } from "./origin";

const name = "postdock";
const legacyName = "postline";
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
  const jar = await cookies();
  const [exp, mac] = (jar.get(name)?.value ?? jar.get(legacyName)?.value ?? "").split(".");
  if (!(Number(exp) > Date.now() && !!mac && equal(mac, sign(exp)))) return false;
  // Legacy owner mode is global. Owner membership or another workspace disables
  // it everywhere so the owner must use the scoped Better Auth membership path.
  const [{ ensureLegacyWorkspace }, { db }, { workspaces, workspaceMembers }, { eq, ne }] = await Promise.all([
    import("./workspace"),
    import("./db"),
    import("./schema"),
    import("drizzle-orm"),
  ]);
  const owner = await ensureLegacyWorkspace();
  const [membership] = await db.select({ userId: workspaceMembers.userId })
    .from(workspaceMembers)
    .where(eq(workspaceMembers.workspaceId, owner.id))
    .limit(1);
  if (membership) return false;
  const [other] = await db.select({ id: workspaces.id })
    .from(workspaces)
    .where(ne(workspaces.id, owner.id))
    .limit(1);
  return !other;
}
const callerCookie = "postdock_attempt";
// Share both limits across Next.js bundles in the same process.
const runtime = globalThis as typeof globalThis & {
  postdockLogin?: { failures: Map<string, number>; total: number; reset: number };
};
const attempts = (runtime.postdockLogin ??= {
  failures: new Map<string, number>(),
  total: 0,
  reset: 0,
});
export async function login(email: string, password: string) {
  const jar = await cookies();
  const now = Date.now();
  if (now >= attempts.reset) {
    attempts.failures.clear();
    attempts.total = 0;
    attempts.reset = now + 60_000;
  }
  let caller = jar.get(callerCookie)?.value;
  const count = caller ? attempts.failures.get(caller) ?? 0 : 0;
  // The account limit also bounds the map when a caller discards cookies.
  if (count >= 15 || attempts.total >= 60) {
    const seconds = Math.ceil((attempts.reset - now) / 1000);
    return `Too many attempts. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  }
  const options = {
    sameSite: "lax",
    secure: appOrigin(process.env.APP_URL ?? "")?.protocol !== "http:",
    httpOnly: true,
    path: "/",
  } as const;
  const exp = String(now + life * 1000);
  const mac = sign(exp);
  if (
    !mac ||
    !equal(password, process.env.OWNER_PASSWORD) ||
    !equal(email.trim().toLowerCase(), process.env.OWNER_EMAIL?.toLowerCase())
  ) {
    if (!caller || !count) {
      caller = randomUUID();
      jar.set(callerCookie, caller, { ...options, maxAge: 60 });
    }
    attempts.failures.set(caller, count + 1);
    attempts.total++;
    return "Check your email and password.";
  }
  if (caller) {
    attempts.failures.delete(caller);
    jar.delete(callerCookie);
  }
  if (jar.has(legacyName)) jar.delete(legacyName);
  jar.set(name, exp + "." + mac, { ...options, maxAge: life });
}
export async function logout() {
  const jar = await cookies();
  jar.delete(name);
  jar.delete(legacyName);
}
