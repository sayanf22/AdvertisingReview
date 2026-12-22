import { z } from "zod";
import { getBoss, ensureQueue } from "../boss";
import { decrypt, encrypt, hkdf } from "../crypto";
import { log } from "../log";
import { EMAIL_KINDS, type EmailData, type EmailKind } from "./templates";

/**
 * Every email is a pg-boss job (D14). pg-boss stores job data in plain tables, so the payload
 * (recipient, kind, data such as the approval code or the reset link) is sealed with AES-256-GCM
 * (key hkdf("job-payload"), AAD = queue name). The job row holds only `{ v, p }`.
 *
 * Auth flows call `queueEmail` without awaiting it (`void queueEmail(...)`), so whether an email is
 * sent never changes the response time.
 */

export const EMAIL_QUEUE = "email.send";

/** Retries with backoff on 429/5xx; completed jobs are deleted after 1 hour. */
export const EMAIL_QUEUE_OPTIONS = {
  retryLimit: 8,
  retryDelay: 10,
  retryBackoff: true,
  retryDelayMax: 900,
  expireInSeconds: 120,
  retentionSeconds: 2 * 24 * 3600,
  deleteAfterSeconds: 3600,
} as const;

const PAYLOAD_KEY = "job-payload";

export type SealedJob = { v: 1; p: string };
export type EmailPayload = { [K in EmailKind]: { kind: K; to: string; data: EmailData[K] } }[EmailKind];

const sealedSchema = z.strictObject({ v: z.literal(1), p: z.string().min(1).max(200_000) });
const payloadSchema = z.strictObject({
  kind: z.enum(EMAIL_KINDS),
  to: z.email().max(254),
  data: z.record(z.string(), z.unknown()),
});

export function sealEmail(payload: EmailPayload): SealedJob {
  return { v: 1, p: encrypt(hkdf(PAYLOAD_KEY), JSON.stringify(payload), EMAIL_QUEUE).toString("base64") };
}

export function openEmail(job: unknown): EmailPayload {
  const sealed = sealedSchema.parse(job);
  const plain = decrypt(hkdf(PAYLOAD_KEY), Buffer.from(sealed.p, "base64"), EMAIL_QUEUE).toString("utf8");
  return payloadSchema.parse(JSON.parse(plain)) as EmailPayload;
}

/** Queues one email. Resolves to the job id. Never log `to` or `data`. */
export async function queueEmail<K extends EmailKind>(kind: K, to: string, data: EmailData[K]): Promise<string | null> {
  const payload = { kind, to: to.trim().toLowerCase(), data } as EmailPayload;
  payloadSchema.parse(payload);
  const boss = await getBoss();
  await ensureQueue(boss, EMAIL_QUEUE, EMAIL_QUEUE_OPTIONS);
  return boss.send(EMAIL_QUEUE, sealEmail(payload), EMAIL_QUEUE_OPTIONS);
}

/** Fire-and-forget variant for request handlers: failures are logged (kind only), never thrown. */
export function sendEmailLater<K extends EmailKind>(kind: K, to: string, data: EmailData[K]): void {
  queueEmail(kind, to, data).catch((error) => log.error("could not queue email", { kind, error }));
}
