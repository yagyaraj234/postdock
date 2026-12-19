import { createAuthClient } from "better-auth/react";
import { inferAdditionalFields } from "better-auth/client/plugins";
import type { auth } from "./auth-server";

export { createAuthClient };

// Type-only import keeps server secrets, the database, and Resend out of the
// browser bundle while preserving additional-field and plugin inference.
export const authClient = createAuthClient({
  plugins: [inferAdditionalFields<typeof auth>()],
});

export function authError(result: unknown): string | null {
  if (!result || typeof result !== "object" || !("error" in result)) return null;
  const error = (result as { error: unknown }).error;
  if (!error) return null;
  if (typeof error === "string") return error;
  if (typeof error === "object" && "message" in error)
    return String((error as { message: unknown }).message);
  return "Authentication request failed.";
}
