import { z } from "zod";
import { claimCookie, claimCookieName, requestSignup, SIGNUP_MIN_MS, TEXT } from "@/server/cards/claim";
import { readCookie } from "@/server/http/cookies";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route, tooMany } from "@/server/http/response";
import { TURNSTILE_REQUIRED } from "@/server/turnstile";

/**
 * POST /api/claim/signup {email, password, ownerName, businessName, phone?, turnstileToken}
 * with the claim ticket cookie (plan section 4 step 3).
 *
 *   200 {ok: true}                     "Waiting for approval": the same for a new email and for one that
 *                                      already has an account, at least 1.2 s; the ticket is spent
 *   400 {error}                        a field or the password was refused (ticket kept, fix and resend)
 *   400 {code: "turnstile_required", error}
 *   401 {error, restart: true}         no ticket, or it expired (30 minutes): enter the card code again
 *   409 {error, restart: true}         the card can't be set up any more (taken, on hold, limit reached)
 *   429 {error, retryAfter}            5 per hour / 20 per day per network
 */

const body = z.strictObject({
  email: z.string().max(320),
  password: z.string().max(1024),
  ownerName: z.string().max(200),
  businessName: z.string().max(200),
  phone: z.string().max(40).nullable().optional(),
  turnstileToken: z.string().max(2048),
});

const pad = async (started: number) => {
  const wait = SIGNUP_MIN_MS - (Date.now() - started);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
};

export const POST = route(async (req) => {
  const started = Date.now();
  assertSameOrigin(req);
  const input = await readJson(req, body);
  const clear = { "Set-Cookie": claimCookie("", 0) };
  const result = await requestSignup(readCookie(req, claimCookieName()), input, {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent") ?? "",
  });
  switch (result.kind) {
    case "limited":
      return tooMany(result.retryAfter, TEXT.tooMany);
    case "no_ticket":
      return json({ error: TEXT.restart, restart: true }, { status: 401, headers: clear });
    case "turnstile":
      return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
    case "invalid":
      return json({ error: result.error }, { status: 400 });
    case "restart":
      return json({ error: result.error, restart: true }, { status: 409, headers: clear });
    case "accepted":
      await pad(started);
      return json({ ok: true }, { headers: clear });
  }
});
