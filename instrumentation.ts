export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateConfig } = await import("./lib/security");
    try {
      validateConfig();
    } catch (error) {
      // Next can keep listening after a failed instrumentation hook.
      if (process.env.NODE_ENV !== "production") throw error;
      console.error(error instanceof Error ? error.message : "Invalid server settings.");
      process.exit(1);
    }
    const { recover, wake, drain, isStopping } = await import("./lib/queue");
    const { refreshAccounts } = await import("./lib/refresh");
    const refresh = () =>
      refreshAccounts().catch(() => {
        console.warn("Could not check account expiry. Will retry at the next refresh.");
      });
    let check = refresh().then(recover).catch(wake);
    const timer = setInterval(() => {
      check = refresh();
    }, 12 * 60 * 60_000).unref();

    if (process.env.NEXT_MANUAL_SIG_HANDLE) {
      async function shutdown() {
        if (isStopping()) return;
        clearInterval(timer);
        // Unfinished claims stay in sending for recovery, never automatically republish.
        setTimeout(() => process.exit(1), 25_000).unref();
        await Promise.allSettled([drain(), check]);
        process.exit(0);
      }
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    }
  }
}
