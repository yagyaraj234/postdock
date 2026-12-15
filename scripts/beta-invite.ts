import "dotenv/config";
import { betaInviteEmail, betaSecret, inviteCode } from "../lib/beta-credentials";

const email = betaInviteEmail(process.argv[2] ?? "");
const secret = betaSecret();
if (!email || !secret) {
  console.error("Set POSTDOCK_BETA_INVITE_SECRET to 64 lowercase hex characters and supply a valid email different from OWNER_EMAIL.");
  process.exitCode = 1;
} else {
  console.log(inviteCode(secret, email, Date.now() + 48 * 3600_000));
}
