import { z } from "zod";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { pageMarkers } from "@/server/scan/unknown-slugs";
import { TURNSTILE_REQUIRED, verifyTurnstile } from "@/server/turnstile";

/**
 * POST /api/pages/verify {slug, turnstileToken} (plan section 9): after 60 unknown page addresses in
 * 10 minutes from one network, /p/{slug} asks for this check. Passing it sets the page marker for that
 * one slug and this network (src/server/scan/unknown-slugs.ts), so the page, its /go links and its
 * alerts open for this browser. The answer is the same whether the slug has a page or not, and the
 * network's counter is not cleared: one check opens one address.
 *
 *   200 {ok: true}                           marker set
 *   400 {code: "turnstile_required", error}  check missing or failed
 *   429                                      more than 30 checks in 10 minutes from this network
 *                                            (shared with /api/scan/verify)
 */

const body = z.strictObject({ slug: z.string().regex(/^[a-z0-9-]{1,60}$/), turnstileToken: z.string().min(1).max(2048) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const { slug, turnstileToken } = await readJson(req, body);
  const ip = clientIp(req);
  const quota = await limiter("turnstile_check_ip", LIMITS.turnstileChecksPerIp).consume(ip);
  if (!quota.allowed) return tooMany(quota.retryAfter);
  if (!(await verifyTurnstile(turnstileToken, { ip, action: "page_check" }))) return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
  const headers = new Headers();
  for (const cookie of pageMarkers(slug, ip)) headers.append("Set-Cookie", cookie);
  return json({ ok: true }, { headers });
});
