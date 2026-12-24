import { createHmac } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { safeEqual } from "../crypto";
import { withSystem } from "../db/context";
import { emailSuppressions, webhookEvents } from "../db/schema";
import { LIMITS } from "../limits";

/**
 * Resend webhooks (bounces, complaints, suppressions), signed through Svix
 * (https://docs.svix.com/receiving/verifying-payloads/how-manual):
 *
 *   signed content = `${svix-id}.${svix-timestamp}.${raw body}`
 *   key            = base64-decoded part of RESEND_WEBHOOK_SECRET after "whsec_"
 *   svix-signature = space-separated "v1,<base64 HMAC-SHA256>" entries; one must match.
 *
 * The timestamp must be within LIMITS.resendWebhook.toleranceSeconds of the server clock, and each
 * svix-id is processed once (Resend retries keep the id).
 */

export type SvixHeaders = { id: string; timestamp: string; signature: string };

/** True when the raw body was signed with `secret` within the tolerance. Constant-time compare. */
export function verifySvixSignature(body: string, headers: SvixHeaders, secret: string, now = Date.now()): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || id.length > 255 || !/^\d{1,12}$/.test(timestamp) || !signature || signature.length > 4096) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > LIMITS.resendWebhook.toleranceSeconds) return false;
  if (!secret.startsWith("whsec_")) return false;
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`, "utf8").digest();
  let ok = false;
  for (const entry of signature.split(" ")) {
    const comma = entry.indexOf(",");
    if (comma === -1 || entry.slice(0, comma) !== "v1") continue;
    // Check every entry (no early exit), so timing doesn't depend on which one matched.
    if (safeEqual(Buffer.from(entry.slice(comma + 1), "base64"), expected)) ok = true;
  }
  return ok;
}

/**
 * The parts of Resend's payloads we use. Resend adds fields over time, so other fields are ignored;
 * everything used is type- and length-checked.
 */
const address = z.email().max(254);
const event = z.object({
  type: z.string().min(1).max(100),
  data: z
    .object({
      to: z.array(z.string().max(320)).max(50).optional(),
      email: z.string().max(320).optional(),
      origin: z.string().max(40).optional(),
      bounce: z.object({ type: z.string().max(40).optional() }).optional(),
    })
    .optional(),
});

export type WebhookOutcome = "invalid" | "duplicate" | "suppressed" | "unsuppressed" | "ignored";
type Reason = "bounce" | "complaint" | "manual";

/** What the event means for our suppression list. */
function decide(e: z.infer<typeof event>): { suppress?: Reason; unsuppress?: true; emails: string[] } {
  const valid = (list: (string | undefined)[]) =>
    list.flatMap((value) => {
      const parsed = address.safeParse(value?.trim().toLowerCase());
      return parsed.success ? [parsed.data] : [];
    });
  const data = e.data ?? {};
  switch (e.type) {
    case "email.bounced":
      // Only hard bounces: a temporary one (mailbox full) may still deliver later.
      return data.bounce?.type === "Permanent" ? { suppress: "bounce", emails: valid(data.to ?? []) } : { emails: [] };
    case "email.complained":
      return { suppress: "complaint", emails: valid(data.to ?? []) };
    case "suppression.added": {
      const origin = data.origin === "bounce" || data.origin === "complaint" ? data.origin : "manual";
      return { suppress: origin, emails: valid([data.email]) };
    }
    case "suppression.removed":
      return { unsuppress: true, emails: valid([data.email]) };
    default:
      return { emails: [] };
  }
}

/** Parses and applies one verified delivery, once per svix-id. "invalid" for a malformed body. */
export async function applyResendEvent(svixId: string, rawBody: string): Promise<WebhookOutcome> {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return "invalid";
  }
  const result = event.safeParse(json);
  if (!result.success) return "invalid";
  const parsed = result.data;
  const action = decide(parsed);
  return withSystem(async (tx) => {
    const fresh = await tx
      .insert(webhookEvents)
      .values({ id: svixId, type: parsed.type })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    if (fresh.length === 0) return "duplicate";
    if (action.emails.length === 0) return "ignored";
    if (action.unsuppress) {
      for (const email of action.emails) await tx.delete(emailSuppressions).where(sql`${emailSuppressions.email} = ${email}`);
      return "unsuppressed";
    }
    for (const email of action.emails) {
      await tx
        .insert(emailSuppressions)
        .values({ email, reason: action.suppress! })
        .onConflictDoUpdate({ target: emailSuppressions.email, set: { reason: action.suppress!, updatedAt: sql`now()` } });
    }
    return "suppressed";
  });
}

/** True when Resend told us this address bounced or complained (the worker then skips it). */
export async function isSuppressed(email: string): Promise<boolean> {
  const rows = await withSystem((tx) =>
    tx.select({ email: emailSuppressions.email }).from(emailSuppressions).where(sql`${emailSuppressions.email} = ${email.trim().toLowerCase()}`).limit(1),
  );
  return rows.length === 1;
}

/** Deletes processed delivery ids older than LIMITS.resendWebhook.keepEventsDays (daily purge). */
export async function purgeWebhookEvents(): Promise<number> {
  const keep = `${LIMITS.resendWebhook.keepEventsDays} days`;
  const rows = await withSystem((tx) =>
    tx.delete(webhookEvents).where(sql`${webhookEvents.receivedAt} < now() - ${keep}::interval`).returning({ id: webhookEvents.id }),
  );
  return rows.length;
}
