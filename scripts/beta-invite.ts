import "dotenv/config";
import { betaEmail, betaSecret, inviteCode } from "../lib/beta-credentials";

const email = betaEmail(process.argv[2] ?? "");
const secret = betaSecret();
if (!email || !secret) {
  console.error("Set POSTDOCK_BETA_INVITE_SECRET to 64 lowercase hex characters and supply a valid email.");
  process.exitCode = 1;
} else {
  console.log(inviteCode(secret, email, Date.now() + 48 * 3600_000));
}
