import type { Job, JobResult, PgBoss } from "pg-boss";
import { EMAIL_QUEUE, EMAIL_QUEUE_OPTIONS, openEmail, type SealedJob } from "@/server/email/queue";
import { renderEmail } from "@/server/email/templates";
import { getTransport, PermanentEmailError, TransientEmailError } from "@/server/email/transport";
import { ensureQueue } from "@/server/boss";
import { config } from "@/server/config";
import { LIMITS } from "@/server/limits";
import { log } from "@/server/log";

/**
 * Worker for `email.send` (D14): opens the sealed payload, renders the template, sends through the
 * transport with the job id as idempotency key, at most LIMITS.email.sendsPerSecond through Resend.
 *
 * Job output never contains the recipient, the subject or the body: only status words.
 * Transient failures (429, 5xx, network) are retried by pg-boss with backoff; permanent ones are
 * dead-lettered at once so a bad address is not retried for hours.
 */

const SPACING_MS = Math.ceil(1000 / LIMITS.email.sendsPerSecond);
let nextSlot = 0;

/** Waits for the next send slot (single worker process, so a local spacing is enough). */
async function throttle() {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + SPACING_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export async function sendOne(job: Job<SealedJob>): Promise<JobResult> {
  let payload;
  try {
    payload = openEmail(job.data);
  } catch {
    log.error("email job payload could not be opened", { jobId: job.id });
    return { id: job.id, status: "deadletter", output: { result: "unreadable" } };
  }
  const message = renderEmail(payload.kind, payload.data as never);
  // The spacing protects Resend's rate limit; the local capture file has none.
  if (config().EMAIL_TRANSPORT === "resend") await throttle();
  try {
    await getTransport().send({ id: job.id, kind: payload.kind, to: payload.to, ...message });
    log.info("email sent", { jobId: job.id, kind: payload.kind });
    return { id: job.id, status: "completed", output: { result: "sent" } };
  } catch (error) {
    if (error instanceof PermanentEmailError) {
      log.error("email rejected by provider", { jobId: job.id, kind: payload.kind, reason: error.message });
      return { id: job.id, status: "deadletter", output: { result: "rejected", reason: error.message } };
    }
    const reason = error instanceof TransientEmailError ? error.message : "send failed";
    log.warn("email send failed, will retry", { jobId: job.id, kind: payload.kind, reason });
    return { id: job.id, status: "failed", output: { result: "retry", reason } };
  }
}

export async function startEmailWorker(boss: PgBoss) {
  await ensureQueue(boss, EMAIL_QUEUE, EMAIL_QUEUE_OPTIONS);
  await boss.work<SealedJob>(
    EMAIL_QUEUE,
    // burstWhenBatchFull: while there is a backlog, fetch the next job at once instead of waiting a
    // full poll interval (otherwise the worker sends at most one email per second).
    { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 1, perJobResults: true, burstWhenBatchFull: true },
    async (jobs: Job<SealedJob>[]) => {
      const results: JobResult[] = [];
      for (const job of jobs) results.push(await sendOne(job));
      return results;
    },
  );
}
