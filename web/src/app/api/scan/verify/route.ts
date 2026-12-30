import { z } from "zod";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { clearScanCheck } from "@/server/scan/unknown-ids";
import { TURNSTILE_REQUIRED, verifyTurnstile } from "@/server/turnstile";

/**
 * POST /api/scan/verify {turnstileToken} (D19): after 20 unknown QR ids in 10 minutes from one network
 * the card screen asks for this check; passing it clears that soft counter. The hard cap (60 per 10
 * minutes → 429) stays.
 *   200 {ok: true}                           soft counter cleared
 *   400 {code: "turnstile_required", error}  check missing or failed
 *   429                                      more than 30 checks in 10 minutes from this network
 *                                            (shared with /api/pages/verify)
 */

const body = z.strictObject({ turnstileToken: z.string().min(1).max(2048) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const { turnstileToken } = await readJson(req, body);
  const ip = clientIp(req);
  const quota = await limiter("turnstile_check_ip", LIMITS.turnstileChecksPerIp).consume(ip);
  if (!quota.allowed) return tooMany(quota.retryAfter);
  if (!(await verifyTurnstile(turnstileToken, { ip, action: "scan_check" }))) return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
  await clearScanCheck(ip);
  return json({ ok: true });
});
