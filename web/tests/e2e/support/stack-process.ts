import { cleanRunDir, startStack } from "../../support/stack";

/**
 * Run with `node --import tsx` by tests/e2e/global-setup.ts: starts the stack, reports its info over
 * IPC, and on "stop" (or when Playwright goes away) stops the app and worker and drops the database.
 */
async function main() {
  const { stop, ...info } = await startStack();
  process.send?.({ type: "ready", info });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    await stop().catch(() => undefined);
    if (process.env.KEEP_TEST_LOGS !== "1") cleanRunDir(info);
    process.exit(0);
  };
  process.on("message", (message) => {
    if (message === "stop") void shutdown();
  });
  process.on("disconnect", () => void shutdown());
}

main().catch((error: unknown) => {
  process.send?.({ type: "error", error: error instanceof Error ? (error.stack ?? error.message) : String(error) });
  process.exit(1);
});
