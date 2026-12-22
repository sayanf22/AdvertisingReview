import { hmac } from "./crypto";
import type { Tx } from "./db/context";
import { auditLog } from "./db/schema";
import { redact } from "./log";

/**
 * Insert-only audit log (plan section 7): every owner action (approve, reject, hold, release, export,
 * print file, sell, replace card, suspend, role change) and every login. Write it in the same
 * transaction as the change, so there is never a change without its record.
 *
 * - `action`: dotted lowercase name, e.g. `card.sell`, `user.approve`, `batch.print_file`.
 * - `target`: what was acted on, as an id (`qr:7K3M9P2QXH4T`, `user:<uuid>`), never an email.
 * - `ip`: stored only as HMAC (hkdf key "hmac:ip").
 * - `meta`: small facts; secret-looking keys are dropped and emails masked (same rules as the logger).
 */

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;

export type AuditEntry = {
  actorId: string | null;
  action: string;
  target?: string | null;
  ip?: string | null;
  meta?: Record<string, unknown>;
};

export async function audit(tx: Tx, entry: AuditEntry): Promise<void> {
  if (!ACTION.test(entry.action) || entry.action.length > 80) throw new Error(`audit: bad action name ${entry.action}`);
  await tx.insert(auditLog).values({
    actorId: entry.actorId,
    action: entry.action,
    target: entry.target ?? null,
    ipHash: entry.ip ? hmac("ip", entry.ip) : null,
    meta: redact(entry.meta ?? {}) as Record<string, unknown>,
  });
}
