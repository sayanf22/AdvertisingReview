import type { Job, JobResult, PgBoss } from "pg-boss";
import { EMAIL_QUEUE, EMAIL_QUEUE_OPTIONS, openEmail, type SealedJob } from "@/server/email/queue";
import { clearQuotaStops, quotaState, recordQuotaStop, resumeAt, type QuotaScope } from "@/server/email/quota";
import { renderEmail } from "@/server/email/templates";
import { getTransport, PermanentEmailError, QuotaEmailError, TransientEmailError, type EmailTransport } from "@/server/email/transport";
import { isSuppressed } from "@/server/email/webhook";
import { ensureQueue, getBoss } from "@/server/boss";
import { config } from "@/server/config";
import { LIMITS } from "@/server/limits";
import { log } from "@/server/log";
import { alertOwners } from "@/server/owners";

/**
 * Worker for `email.send` (D14): opens the sealed payload, renders the template, sends through the
 * transport with the job id as idempotency key, one at a time and at most LIMITS.email.sendsPerSecond
 * through Resend (its limit is 10 requests per second per team).
 *
 * - Addresses Resend reported as bounced or complained (email_suppressions, from the webhook) are
 *   skipped.
 * - Gaadi Hatao alerts older than LIMITS.gaadiHatao.emailMaxAgeSeconds are dropped instead of sent late.
 * - Daily or monthly quota used up: the email is sent again after the reset (a new job with
 *   startAfter, so no retry is spent), every later email waits for the same time without calling
 *   Resend, and the owner is alerted once (console overview at once; an email once sending resumes).
 * - Other transient failures (rate limit, 5xx, network) are retried by pg-boss with backoff;
 *   permanent ones are dead-lettered at once so a bad address is not retried for hours.
 *
 * Job output never contains the recipient, the subject or the body: only status words.
 */

const SPACING_MS = Math.ceil(1000 / LIMITS.email.sendsPerSecond);

/** True when a Gaadi Hatao alert was raised more than LIMITS.gaadiHatao.emailMaxAgeSeconds ago (or has no valid time). */
function isStale(at: unknown, now = Date.now()): boolean {
  const raised = typeof at === "string" ? Date.parse(at) : NaN;
  return !Number.isFinite(raised) || now - raised > LIMITS.gaadiHatao.emailMaxAgeSeconds * 1000;
}
let nextSlot = 0;

/** Waits for the next send slot (single worker process, so a local spacing is enough). */
async function throttle() {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + SPACING_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export type SendDeps = {
  transport: () => EmailTransport;
  /** Queues the same sealed email again to run at `startAfter`. */
  defer: (data: SealedJob, startAfter: Date) => Promise<unknown>;
  alert: (scope: QuotaScope, until: Date) => void;
};

const defaults: SendDeps = {
  transport: getTransport,
  defer: async (data, startAfter) => (await getBoss()).send(EMAIL_QUEUE, data, { ...EMAIL_QUEUE_OPTIONS, startAfter }),
  alert: (scope, until) => alertOwners("owner_email_paused", { scope, until: until.toUTCString() }),
};

export async function sendOne(job: Job<SealedJob>, deps: SendDeps = defaults): Promise<JobResult> {
  let payload;
  try {
    payload = openEmail(job.data);
  } catch {
    log.error("email job payload could not be opened", { jobId: job.id });
    return { id: job.id, status: "deadletter", output: { result: "unreadable" } };
  }
  if (payload.kind === "vehicle_alert" && isStale(payload.data.at)) {
    // A "move your car" alert hours late (quota pause, retries) only confuses the owner and spends quota.
    log.warn("alert email dropped: too old to be useful", { jobId: job.id });
    return { id: job.id, status: "completed", output: { result: "stale" } };
  }
  if (await isSuppressed(payload.to)) {
    log.warn("email skipped: the address bounced or complained", { jobId: job.id, kind: payload.kind });
    return { id: job.id, status: "completed", output: { result: "suppressed" } };
  }
  const quota = await quotaState();
  if (quota.pause) {
    await deps.defer(job.data, quota.pause.until);
    return { id: job.id, status: "completed", output: { result: "deferred", scope: quota.pause.scope } };
  }

  const message = renderEmail(payload.kind, payload.data as never);
  // The spacing protects Resend's rate limit; the local capture file has none.
  if (config().EMAIL_TRANSPORT === "resend") await throttle();
  try {
    await deps.transport().send({ id: job.id, kind: payload.kind, to: payload.to, ...message });
    if (quota.ended) await clearQuotaStops();
    log.info("email sent", { jobId: job.id, kind: payload.kind });
    return { id: job.id, status: "completed", output: { result: "sent" } };
  } catch (error) {
    if (error instanceof QuotaEmailError) {
      const until = resumeAt(error.scope);
      const { alert } = await recordQuotaStop(error.scope, until);
      await deps.defer(job.data, until);
      if (alert) {
        log.error("email paused: Resend quota used up", { scope: error.scope, until: until.toISOString() });
        deps.alert(error.scope, until);
      }
      return { id: job.id, status: "completed", output: { result: "deferred", scope: error.scope } };
    }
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
    // full poll interval (otherwise the worker sends at most one email per second). One job at a time,
    // so the spacing above is the whole send rate.
    { batchSize: 1, localConcurrency: 1, pollingIntervalSeconds: 1, perJobResults: true, burstWhenBatchFull: true },
    async (jobs: Job<SealedJob>[]) => {
      const results: JobResult[] = [];
      for (const job of jobs) results.push(await sendOne(job));
      return results;
    },
  );
}
