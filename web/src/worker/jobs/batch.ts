import type { Job, PgBoss } from "pg-boss";
import { z } from "zod";
import { ensureQueue } from "@/server/boss";
import { cleanupClaimTickets, cleanupPrintFiles, generateBatch, markBatchFailed, runReissue } from "@/server/cards/batches";
import {
  BATCH_GENERATE,
  BATCH_QUEUE_OPTIONS,
  BATCH_REISSUE,
  BATCH_RETRY_LIMIT,
  type BatchJob,
  CLAIM_TICKET_CLEANUP,
  CLEANUP_QUEUE_OPTIONS,
  PRINT_FILE_CLEANUP,
} from "@/server/cards/jobs";
import { log } from "@/server/log";

/**
 * Card jobs (D3, D24): batch generation and code re-issue (CPU-heavy PDF builds stay out of request
 * handling), and the hourly clean-ups. Job data holds ids only; card codes exist only in memory here
 * and in the sealed print file.
 */

const batchJob = z.strictObject({ batchId: z.uuid() });

async function runBatch(job: Job<BatchJob>, run: (batchId: string) => Promise<string>) {
  const { batchId } = batchJob.parse(job.data);
  try {
    const outcome = await run(batchId);
    log.info("batch job finished", { queue: job.name, batchId, outcome });
    return { outcome };
  } catch (error) {
    log.error("batch job failed", { queue: job.name, batchId, attempt: job.retryCount + 1, error });
    // The last attempt marks the batch failed so the console doesn't wait forever.
    if (job.retryCount >= BATCH_RETRY_LIMIT) await markBatchFailed(batchId);
    throw error;
  }
}

export async function startBatchWorker(boss: PgBoss) {
  await ensureQueue(boss, BATCH_GENERATE, BATCH_QUEUE_OPTIONS);
  await ensureQueue(boss, BATCH_REISSUE, BATCH_QUEUE_OPTIONS);
  await ensureQueue(boss, PRINT_FILE_CLEANUP, CLEANUP_QUEUE_OPTIONS);
  await ensureQueue(boss, CLAIM_TICKET_CLEANUP, CLEANUP_QUEUE_OPTIONS);

  const options = { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 1 } as const;
  await boss.work<BatchJob>(BATCH_GENERATE, options, async ([job]) => runBatch(job!, generateBatch));
  await boss.work<BatchJob>(BATCH_REISSUE, options, async ([job]) => runBatch(job!, runReissue));
  await boss.work(PRINT_FILE_CLEANUP, { batchSize: 1 }, async () => {
    const deleted = await cleanupPrintFiles();
    if (deleted) log.info("expired print files deleted", { deleted });
    return { deleted };
  });
  await boss.work(CLAIM_TICKET_CLEANUP, { batchSize: 1 }, async () => ({ deleted: await cleanupClaimTickets() }));

  // Hourly, at different minutes.
  await boss.schedule(PRINT_FILE_CLEANUP, "7 * * * *");
  await boss.schedule(CLAIM_TICKET_CLEANUP, "37 * * * *");
}

export const BATCH_QUEUES = [BATCH_GENERATE, BATCH_REISSUE, PRINT_FILE_CLEANUP, CLAIM_TICKET_CLEANUP];
