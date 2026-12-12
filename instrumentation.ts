export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
    const { recover, wake } = await import("./lib/queue");
    try {
      await recover();
    } catch {
      wake();
    }
  }
}
