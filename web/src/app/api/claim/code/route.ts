import { z } from "zod";
import { checkCardCode, claimCookie, TEXT } from "@/server/cards/claim";
import { parsePublicId } from "@/server/cards/codes";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { TURNSTILE_REQUIRED } from "@/server/turnstile";

/**
 * POST /api/claim/code {publicId, code, turnstileToken} (plan section 4 step 2).
 *
 *   200 {ok: true} + claim ticket cookie (30 minutes)
 *   400 {error, triesLeft?, lockedFor?, held?}   wrong code, locked, on hold, or the card can't be set up
 *   400 {code: "turnstile_required", error}
 *   429 {error, retryAfter}                       10 per hour / 30 per day per network
 */

const body = z.strictObject({
  publicId: z.string().min(1).max(80),
  code: z.string().max(32),
  turnstileToken: z.string().max(2048),
});

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const input = await readJson(req, body);
  const result = await checkCardCode(
    { publicId: parsePublicId(input.publicId), code: input.code, turnstileToken: input.turnstileToken },
    clientIp(req),
  );
  switch (result.kind) {
    case "limited":
      return tooMany(result.retryAfter, TEXT.tooMany);
    case "turnstile":
      return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
    case "refused":
      return json(result.body, { status: 400 });
    case "ok":
      return json({ ok: true }, { headers: { "Set-Cookie": claimCookie(result.token, LIMITS.cardCode.ticketSeconds) } });
  }
});
