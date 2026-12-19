// Public signup is strictly opt-in. Only the exact value "1" enables it;
// every other value (including "true", "0", or unset) keeps it disabled.
// Read at call time so tests and runtime env changes are honored and no
// .env file is ever loaded by this module.
export function publicSignupEnabled(): boolean {
  return process.env.PUBLIC_SIGNUP_ENABLED === "1";
}

// Shared by the browser form and server enforcement so acceptance cannot drift.
export const PUBLIC_SIGNUP_TERMS_VERSION = "foundation-1";
export const PUBLIC_SIGNUP_PRIVACY_VERSION = "foundation-1";
