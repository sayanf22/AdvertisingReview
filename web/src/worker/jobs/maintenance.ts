import type { PgBoss } from "pg-boss";
import { purgeEvents, rollupAnalytics, rotateSalts } from "@/server/analytics/jobs";
import { cleanupAuth } from "@/server/auth/cleanup";
import { ensureQueue } from "@/server/boss";
import { purgeWebhookEvents } from "@/server/email/webhook";
import { log } from "@/server/log";
import { collectMedia } from "@/server/media/gc";
import { purgeReviews } from "@/server/reviews/purge";

/**
 * Daily housekeeping jobs (D3, D7, D18): analytics roll-up, raw event purge, visitor-salt rotation,
 * media clean-up and the clean-up of expired auth rows (sessions, verifications, Better Auth rate-limit
 * rows, pending verifications). Cron times are UTC (pg-boss default), spread out and after midnight in India
 * (UTC+5:30), the analytics day boundary. Each job is idempotent: a missed or repeated run does no harm.
 */

export const ANALYTICS_ROLLUP = "analytics.rollup";
export const EVENTS_PURGE = "events.purge";
export const SALTS_ROTATE = "salts.rotate";
export const MEDIA_GC = "media.gc";
export const AUTH_CLEANUP = "auth.cleanup";

const DAILY_QUEUE_OPTIONS = { retryLimit: 2, retryDelay: 60, expireInSeconds: 30 * 60, deleteAfterSeconds: 7 * 24 * 3600 } as const;

type Job = { name: string; cron: string; run: () => Promise<Record<string, unknown>> };

const jobs: Job[] = [
  { name: ANALYTICS_ROLLUP, cron: "45 18 * * *", run: () => rollupAnalytics() }, // 00:15 IST
  { name: SALTS_ROTATE, cron: "50 19 * * *", run: () => rotateSalts() }, // 01:20 IST
  // 03:10 IST, after the roll-up; also forgets Resend webhook delivery ids older than 30 days and star
  // ratings older than 180 days
  {
    name: EVENTS_PURGE,
    cron: "40 21 * * *",
    run: async () => ({ ...(await purgeEvents()), webhookEvents: await purgeWebhookEvents(), reviews: await purgeReviews() }),
  },
  { name: MEDIA_GC, cron: "17 22 * * *", run: () => collectMedia() }, // 03:47 IST
  { name: AUTH_CLEANUP, cron: "5 23 * * *", run: () => cleanupAuth() }, // 04:35 IST
];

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
