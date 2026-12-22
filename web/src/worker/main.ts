import { PgBoss } from "pg-boss";
import { shareBoss, workerBossOptions } from "@/server/boss";
import { config } from "@/server/config";
import { closeDb } from "@/server/db";
import { log } from "@/server/log";
import { BATCH_QUEUES, startBatchWorker } from "./jobs/batch";
import { startEmailWorker } from "./jobs/email";
import { MAINTENANCE_QUEUES, startMaintenanceWorker } from "./jobs/maintenance";

/**
 * Background worker process (D3): `npm run worker` (systemd unit designtotap-worker in production).
 * Runs pg-boss jobs as dtt_app: email sending, batch generation and code re-issue, hourly print-file
 * and claim-ticket clean-ups, and the daily maintenance jobs (src/worker/jobs/maintenance.ts). Stops
 * gracefully on SIGTERM/SIGINT (active jobs finish first).
 */

async function main() {
  config(); // fail fast on a bad environment
  const boss = new PgBoss(workerBossOptions());
  boss.on("error", (error: unknown) => log.error("pg-boss error", { error }));
  await boss.start();
  shareBoss(boss);

  await startEmailWorker(boss);
  await startBatchWorker(boss);
  await startMaintenanceWorker(boss);
  log.info("worker started", { queues: ["email.send", ...BATCH_QUEUES, ...MAINTENANCE_QUEUES] });

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info("worker stopping", { signal });
    try {
      await boss.stop({ graceful: true, close: true, timeout: 20_000 });
      await closeDb();
    } finally {
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void stop("SIGTERM"));
  process.on("SIGINT", () => void stop("SIGINT"));
}

main().catch((error) => {
  log.error("worker failed to start", { error });
  process.exit(1);
});
