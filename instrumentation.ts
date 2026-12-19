import type { Server } from "node:http";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      const { validatePilot } = await import("./lib/pilot");
      // The caption-only pilot never starts provider refresh or delivery workers.
      if (validatePilot()) return;
      const { validateConfig } = await import("./lib/security");
      validateConfig();
    } catch (error) {
      // Next can keep listening after a failed instrumentation hook.
      if (process.env.NODE_ENV !== "production") throw error;
      console.error(error instanceof Error ? error.message : "Invalid server settings.");
      process.exit(1);
    }
    const { recover, wake, drain, isStopping } = await import("./lib/queue");
    const { refreshAccounts } = await import("./lib/refresh");
    const refresh = (shortOnly = false) =>
      refreshAccounts(shortOnly).catch(() => {
        console.warn("Could not check account expiry. Will retry at the next refresh.");
      });
    let refreshTask = refresh().then(recover).catch(wake);
    let nextLegacyCheck = Date.now() + 12 * 60 * 60_000;
    let checking = true;
    void refreshTask.finally(() => { checking = false; });
    const timer = setInterval(() => {
      if (checking) return;
      checking = true;
      const shortOnly = Date.now() < nextLegacyCheck;
      if (!shortOnly) nextLegacyCheck = Date.now() + 12 * 60 * 60_000;
      refreshTask = refresh(shortOnly).finally(() => { checking = false; });
    }, 30_000).unref();

    if (process.env.NEXT_MANUAL_SIG_HANDLE) {
      // Manual signal handling also disables Next's HTTP drain.
      const { channel } = await import("node:diagnostics_channel");
      const requests = channel("http.server.request.start");
      let server: Server | undefined;
      function captureServer(message: unknown) {
        server = (message as { server: Server }).server;
        requests.unsubscribe(captureServer);
      }
      requests.subscribe(captureServer);

      async function shutdown() {
        if (isStopping()) return;
        clearInterval(timer);
        // Unfinished claims stay in sending for recovery, never automatically republish.
        setTimeout(() => process.exit(1), 25_000).unref();
        await Promise.allSettled([drain(), refreshTask]);
        requests.unsubscribe(captureServer);
        await server?.[Symbol.asyncDispose]();
        process.exit(0);
      }
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    }
  }
}
