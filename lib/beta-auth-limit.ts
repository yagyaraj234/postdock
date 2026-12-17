// Keep password work bounded across all beta users in this process. A single
// address can occupy only one slot, even while its attempt window rolls over.
export function createBetaAuthLimiter() {
  const active = new Set<string>();
  const windows = new Map<string, { reset: number; attempts: number }>();

  return async function limited(action: "login" | "signup" | "reset", email: string, work: () => Promise<boolean>) {
    if (active.size >= 2 || active.has(email)) return false;

    // Fixed windows are inserted in expiry order. Drop expired entries first,
    // then the oldest window at capacity so new invitees aren't locked out.
    const now = Date.now();
    for (const [key, window] of windows) {
      if (window.reset > now) break;
      windows.delete(key);
    }
    const key = `${action}:${email}`;
    let window = windows.get(key);
    if (!window) {
      if (windows.size >= 1024) windows.delete(windows.keys().next().value!);
      window = { reset: now + 60_000, attempts: 0 };
      windows.set(key, window);
    }
    if (window.attempts >= 40) return false;
    window.attempts++;
    active.add(email);
    try { return await work(); }
    finally { active.delete(email); }
  };
}
