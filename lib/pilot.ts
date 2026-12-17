import { z } from "zod";
import { betaSecret } from "./beta-credentials";
import { appOrigin } from "./origin";

function pilotDatabase(value: string | undefined) {
  if (!value || !/^postgres(ql)?:\/\/\S+$/i.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  // postgres.js also accepts query parameters that can override the host or database.
  return !!url.hostname && !url.hash && ["/postdock_pilot", "/postdock_pilot_test"].includes(url.pathname)
    && [...url.searchParams.keys()].every((key) => key === "sslmode" || key === "channel_binding");
}

export function pilotMode() {
  const flag = process.env.POSTDOCK_PILOT;
  if (flag === undefined) return "owner";
  return flag === "1" ? "pilot" : "invalid";
}

// A missing flag retains the existing owner startup and its optional /beta preview.
// Invalid pilot settings must never fall through to owner jobs or credentials.
export function validatePilot() {
  const mode = pilotMode();
  if (mode === "owner") return false;
  if (mode === "invalid") throw Error("Set POSTDOCK_PILOT to 1 or leave it unset.");
  const { APP_URL, OWNER_EMAIL, DATABASE_URL } = process.env;
  const app = appOrigin(APP_URL ?? "");
  if (!app || app.origin !== APP_URL || app.hostname.replace(/\.$/, "") === "postdock.yagyaraj.com")
    throw Error("Set APP_URL to a dedicated pilot origin.");
  if (!pilotDatabase(DATABASE_URL)) throw Error("Set DATABASE_URL to the dedicated pilot database.");
  if (!z.email().safeParse(OWNER_EMAIL).success) throw Error("Set a valid reserved OWNER_EMAIL.");
  if (!betaSecret()) throw Error("Set an independent POSTDOCK_BETA_INVITE_SECRET for the pilot.");

  const ownerKeys = ["OWNER_PASSWORD", "SESSION_SECRET", "ACCOUNT_KEY", "DIRECT_URL", "MEDIA_DIR", "STORAGE_BUCKET"];
  for (const [key, value] of Object.entries(process.env)) {
    if (value && (ownerKeys.includes(key) || /^(MCP|INSTAGRAM|LINKEDIN|THREADS|TELEGRAM|AWS)_/.test(key)))
      throw Error("Remove owner, provider, migration and storage settings from the pilot.");
  }
  return true;
}
