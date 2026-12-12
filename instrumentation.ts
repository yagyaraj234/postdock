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
    const { recover, wake } = await import("./lib/queue");
    const { refreshAccounts } = await import("./lib/refresh");
    const refresh = () =>
      refreshAccounts().catch(() => {
        console.warn("Could not check account expiry. Will retry at the next refresh.");
      });
    setInterval(refresh, 12 * 60 * 60_000).unref();
    void refresh().then(recover).catch(wake);
  }
}
