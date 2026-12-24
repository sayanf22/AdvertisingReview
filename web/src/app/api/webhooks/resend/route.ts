import { config } from "@/server/config";
import { applyResendEvent, verifySvixSignature } from "@/server/email/webhook";
import { clientIp } from "@/server/http/ip";
import { readBytes } from "@/server/http/request";
import { fail, HttpError, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { log } from "@/server/log";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/webhooks/resend: Resend's delivery events, signed through Svix (RUNBOOK step 6).
 *
 * - Server to server: no Origin check and no cookies; the signature (RESEND_WEBHOOK_SECRET) is the
 *   only proof, checked on the raw body before anything is parsed.
 * - At most LIMITS.resendWebhook.maxBytes; LIMITS.resendWebhook.perIpMinute requests per IP; signed
 *   timestamp within 5 minutes; each svix-id applied once.
 * - Hard bounces, complaints and suppression.added put the address on the suppression list (the email
 *   worker skips it and the console shows "Email bounced"); suppression.removed takes it off.
 *
 * Answers: 200 {ok:true} for a verified delivery (also a duplicate or an event we ignore), 400 for a
 * bad signature or body, 404 while no secret is configured, 413 too large, 429 over the limit.
 */

const perIp = () => limiter("resend_webhook_ip", LIMITS.resendWebhook.perIpMinute);

export const POST = route(async (req) => {
  const secret = config().RESEND_WEBHOOK_SECRET;
  if (!secret) throw fail.notFound();
  const rate = await perIp().consume(clientIp(req));
  if (!rate.allowed) return tooMany(rate.retryAfter);

  const tooLarge = () => new HttpError(json({ error: "Too large." }, { status: 413 }));
  const raw = (await readBytes(req, LIMITS.resendWebhook.maxBytes, tooLarge)).toString("utf8");
  const headers = {
    id: req.headers.get("svix-id") ?? "",
    timestamp: req.headers.get("svix-timestamp") ?? "",
    signature: req.headers.get("svix-signature") ?? "",
  };
  if (!verifySvixSignature(raw, headers, secret)) {
    log.warn("resend webhook refused: bad signature or timestamp");
    throw fail.badRequest();
  }

  const outcome = await applyResendEvent(headers.id, raw);
  if (outcome === "invalid") throw fail.badRequest();
  log.info("resend webhook", { outcome });
  return json({ ok: true });
});
