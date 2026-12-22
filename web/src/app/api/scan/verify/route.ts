import { z } from "zod";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route } from "@/server/http/response";
import { clearScanCheck } from "@/server/scan/unknown-ids";
import { TURNSTILE_REQUIRED, verifyTurnstile } from "@/server/turnstile";

/**
 * POST /api/scan/verify {turnstileToken} (D19): after 20 unknown QR ids in 10 minutes from one network
 * the card screen asks for this check; passing it clears that soft counter. The hard cap (60 per 10
 * minutes → 429) stays.
 */

const body = z.strictObject({ turnstileToken: z.string().min(1).max(2048) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const { turnstileToken } = await readJson(req, body);
  const ip = clientIp(req);
  if (!(await verifyTurnstile(turnstileToken, { ip, action: "scan_check" }))) return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
  await clearScanCheck(ip);
  return json({ ok: true });
});
