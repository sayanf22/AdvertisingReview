import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { Resend } from "resend";
import { config } from "../config";
import type { EmailKind } from "./templates";

/**
 * Email delivery (D14). `resend` in production; `capture` (tests and local development only, refused
 * in production by config) appends one JSON line per message to ${EMAIL_CAPTURE_DIR}/emails.jsonl.
 */

export type OutgoingEmail = {
  /** pg-boss job id; also the Resend idempotency key, so a retried job never sends twice. */
  id: string;
  kind: EmailKind;
  to: string;
  subject: string;
  text: string;
  html: string;
};

export interface EmailTransport {
  send(message: OutgoingEmail): Promise<{ providerId: string | null }>;
}

/** Worth retrying later (429, 5xx, network). */
export class TransientEmailError extends Error {
  name = "TransientEmailError";
}
/** Will never succeed as sent (validation, bad key, bad sender): not retried. */
export class PermanentEmailError extends Error {
  name = "PermanentEmailError";
}
/** Resend's daily or monthly sending quota is used up: wait for the reset, don't spend retries. */
export class QuotaEmailError extends Error {
  name = "QuotaEmailError";
  constructor(readonly scope: "daily" | "monthly") {
    super(`resend ${scope}_quota_exceeded (429)`);
  }
}

export const CAPTURE_FILE = "emails.jsonl";

class CaptureTransport implements EmailTransport {
  constructor(private readonly dir: string) {}
  async send(message: OutgoingEmail) {
    await mkdir(this.dir, { recursive: true });
    const line = JSON.stringify({ ...message, from: config().EMAIL_FROM, at: new Date().toISOString() });
    await appendFile(path.join(this.dir, CAPTURE_FILE), `${line}\n`, "utf8");
    return { providerId: null };
  }
}

class ResendTransport implements EmailTransport {
  private readonly client: Resend;
  constructor(apiKey: string) {
    this.client = new Resend(apiKey);
  }
  async send(message: OutgoingEmail) {
    let result: Awaited<ReturnType<Resend["emails"]["send"]>>;
    try {
      result = await this.client.emails.send(
        { from: config().EMAIL_FROM, to: message.to, subject: message.subject, text: message.text, html: message.html },
        { idempotencyKey: message.id },
      );
    } catch {
      // Network failure: no details (they could contain the address).
      throw new TransientEmailError("resend request failed");
    }
    if (result.error) {
      // Quota errors are 429s too, but retrying within minutes only spends retries until the email is
      // dropped (https://resend.com/docs/api-reference/errors).
      if (result.error.name === "daily_quota_exceeded") throw new QuotaEmailError("daily");
      if (result.error.name === "monthly_quota_exceeded") throw new QuotaEmailError("monthly");
      const status = result.error.statusCode;
      // Only the error name and status: Resend messages can quote the recipient.
      const detail = `resend ${result.error.name} (${status ?? "no status"})`;
      if (status === null || status === 429 || status >= 500 || result.error.name === "concurrent_idempotent_requests") {
        throw new TransientEmailError(detail);
      }
      throw new PermanentEmailError(detail);
    }
    return { providerId: result.data?.id ?? null };
  }
}

let transport: EmailTransport | undefined;

export function getTransport(): EmailTransport {
  if (transport) return transport;
  const cfg = config();
  if (cfg.EMAIL_TRANSPORT === "capture") transport = new CaptureTransport(path.resolve(cfg.EMAIL_CAPTURE_DIR!));
  else transport = new ResendTransport(cfg.RESEND_API_KEY!);
  return transport;
}
