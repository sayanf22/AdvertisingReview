import { ensureQueue, getBoss } from "../boss";

/**
 * pg-boss queues for card work (D3, D24). The web process sends, the worker runs them
 * (src/worker/jobs/batch.ts). Job data holds ids only, never card codes.
 */

export const BATCH_GENERATE = "batch.generate";
export const BATCH_REISSUE = "batch.reissue";
/** Hourly: deletes print files past their 24 hours (the cards stay `generated`; re-issue makes a new file). */
export const PRINT_FILE_CLEANUP = "print-file.cleanup";
/** Hourly: deletes claim tickets past their 30 minutes. */
export const CLAIM_TICKET_CLEANUP = "claim-ticket.cleanup";

/** Attempts per batch job before the batch is marked failed. */
export const BATCH_RETRY_LIMIT = 3;

export const BATCH_QUEUE_OPTIONS = {
  retryLimit: BATCH_RETRY_LIMIT,
  retryDelay: 15,
  retryBackoff: true,
  expireInSeconds: 15 * 60,
  deleteAfterSeconds: 24 * 3600,
} as const;

export const CLEANUP_QUEUE_OPTIONS = { retryLimit: 1, expireInSeconds: 10 * 60, deleteAfterSeconds: 3600 } as const;

export type BatchJob = { batchId: string };

export async function sendBatchJob(queue: typeof BATCH_GENERATE | typeof BATCH_REISSUE, data: BatchJob): Promise<string | null> {
  const boss = await getBoss();
  await ensureQueue(boss, queue, BATCH_QUEUE_OPTIONS);
  // The endpoints only send a job after moving the batch to `generating` under a row lock, so one
  // batch never has two live jobs.
  return boss.send(queue, data, BATCH_QUEUE_OPTIONS);
}
