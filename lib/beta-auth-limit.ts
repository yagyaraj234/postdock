type Window = { reset: number; attempts: number };

export function createBetaAuthLimiter(browser: () => Promise<string>) {
  const windows = new Map<string, Map<string, Window>>();
  const emails = new Set<string>();
  const clients = new Set<string>();
  const queue: { action: string; start: () => void }[] = [];

  return async function limited(action: "login" | "signup" | "reset", email: string, work: () => Promise<boolean>) {
    const client = await browser();
    if (emails.has(email) || clients.has(client)) return false;
    // Leave room for other actions when both password slots are busy.
    if (queue.filter((entry) => entry.action === action).length >= 2) return false;

    const now = performance.now();
    const bucket = windows.get(action) ?? new Map<string, Window>();
    windows.set(action, bucket);
    for (const [key, window] of bucket) {
      if (window.reset > now) break;
      bucket.delete(key);
    }
    const address = bucket.get(email);
    const caller = bucket.get(client);
    if ((address?.attempts ?? 0) >= 40 || (caller?.attempts ?? 0) >= 15) return false;
    // A full action bucket must not reset a live quota or block other actions.
    if (bucket.size + Number(!address) + Number(!caller) > 2048) return false;
    for (const key of [email, client]) {
      const window = bucket.get(key) ?? { reset: now + 60_000, attempts: 0 };
      window.attempts++;
      bucket.set(key, window);
    }

    emails.add(email);
    clients.add(client);
    if (emails.size > 2) await new Promise<void>((start) => queue.push({ action, start }));
    try { return await work(); }
    finally {
      emails.delete(email);
      clients.delete(client);
      queue.shift()?.start();
    }
  };
}
