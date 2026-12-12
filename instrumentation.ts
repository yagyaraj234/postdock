export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.DATABASE_URL) {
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
