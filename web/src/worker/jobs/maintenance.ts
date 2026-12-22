import type { PgBoss } from "pg-boss";
import { ensureQueue } from "@/server/boss";
import { log } from "@/server/log";
import { collectMedia } from "@/server/media/gc";

/**
 * Daily housekeeping jobs (D3): media clean-up. Cron times are UTC (pg-boss default) and spread out so
 * the jobs don't run at once. Each job is idempotent: a missed or repeated run does no harm.
 */

export const MEDIA_GC = "media.gc";

const DAILY_QUEUE_OPTIONS = { retryLimit: 2, retryDelay: 60, expireInSeconds: 30 * 60, deleteAfterSeconds: 7 * 24 * 3600 } as const;

type Job = { name: string; cron: string; run: () => Promise<Record<string, number>> };

const jobs: Job[] = [{ name: MEDIA_GC, cron: "17 22 * * *", run: collectMedia }];

export async function startMaintenanceWorker(boss: PgBoss) {
  for (const job of jobs) {
    await ensureQueue(boss, job.name, DAILY_QUEUE_OPTIONS);
    await boss.work(job.name, { batchSize: 1 }, async () => {
      const result = await job.run();
      log.info("maintenance job finished", { queue: job.name, ...result });
      return result;
    });
    await boss.schedule(job.name, job.cron);
  }
}

export const MAINTENANCE_QUEUES = jobs.map((j) => j.name);
