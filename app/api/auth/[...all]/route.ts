import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "../../../../lib/auth-server";
import { publicSignupEnabled } from "../../../../lib/public-signup";
import {
  AuthRateLimitError,
  consumeAuthEmailLimit,
  consumeAuthIpLimit,
} from "../../../../lib/auth-rate-limit";
import { authRequestIp } from "../../../../lib/auth-ip";

const handler = toNextJsHandler(auth);

// Better Auth mounts at the default /api/auth base path.
const signUpEmailPath = "/api/auth/sign-up/email";
const signInEmailPath = "/api/auth/sign-in/email";
const emailRules: Record<string, {
  action: "sign-up" | "sign-in" | "reset-request" | "verification-request";
  window: number;
  max: number;
}> = {
  "/api/auth/sign-up/email": { action: "sign-up", window: 3600, max: 3 },
  "/api/auth/sign-in/email": { action: "sign-in", window: 900, max: 10 },
  "/api/auth/request-password-reset": { action: "reset-request", window: 3600, max: 3 },
  "/api/auth/forget-password": { action: "reset-request", window: 3600, max: 3 },
  "/api/auth/send-verification-email": { action: "verification-request", window: 3600, max: 3 },
};

async function enforceAuthLimits(request: Request, pathname: string) {
  if (pathname === signInEmailPath) {
    await consumeAuthIpLimit("sign-in", authRequestIp(request.headers), 900, 20);
  }
  const rule = emailRules[pathname];
  if (!rule) return;
  const body = await request.clone().json().catch(() => null) as { email?: unknown } | null;
  if (typeof body?.email !== "string") return; // Better Auth validates shape; IP limits still apply.
  await consumeAuthEmailLimit(rule.action, body.email, rule.window, rule.max);
}

export async function POST(request: Request): Promise<Response> {
  const pathname = new URL(request.url).pathname.replace(/\/+$/, "");
  if (pathname === signUpEmailPath && !publicSignupEnabled()) {
    // Public signup is disabled by default: answer 404 with no-store so the
    // endpoint is indistinguishable from a route that does not exist.
    // Every other auth endpoint (login, reset, verification, session) stays
    // available for the migrated owner.
    return new Response(null, {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }
  try {
    await enforceAuthLimits(request, pathname);
  } catch (error) {
    if (error instanceof AuthRateLimitError) {
      return new Response(JSON.stringify({ message: error.message }), {
        status: 429,
        headers: {
          "content-type": "application/json",
          "cache-control": "no-store",
          "retry-after": String(error.retryAfter),
        },
      });
    }
    throw error;
  }
  return handler.POST(request);
}

export const GET = handler.GET;
export const PATCH = handler.PATCH;
export const PUT = handler.PUT;
export const DELETE = handler.DELETE;
