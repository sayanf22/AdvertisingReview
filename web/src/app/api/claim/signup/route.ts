import { z } from "zod";
import { requestSignup, SIGNUP_MIN_MS, TEXT } from "@/server/cards/claim";
import { parsePublicId } from "@/server/cards/codes";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, route, tooMany } from "@/server/http/response";
import { TURNSTILE_REQUIRED } from "@/server/turnstile";
/**
 * POST /api/claim/signup {publicId, email, password, ownerName, businessName?, phone, turnstileToken, consent}
 * from the /setup screen of a card that is In stock (plan section 4 step 3; FEAT-0: no card code).
 *
 *   200 {ok: true}                 "Waiting for approval": the same for a new email and for one that
 *                                  already has an account, at least 1.2 s
 *   400 {error}                    a field or the password was refused (fix and resend), or consent isn't
 *                                  true (the Privacy Notice and Terms weren't accepted; checked before the
 *                                  new/existing email split, so it says nothing about the email)
 *   400 {code: "turnstile_required", error}
 *   409 {error, held?}             unknown card, or a card that can't take a request (not in stock,
 *                                  being set up, on hold, sign-up limit reached): one answer for all
 *   429 {error, retryAfter}        5 per hour / 20 per day per network
 */
const body = z.strictObject({
  publicId: z.string().min(1).max(80),
  email: z.string().max(320),
  password: z.string().max(1024),
  ownerName: z.string().max(200),
  businessName: z.string().max(200).nullable().optional(),
  phone: z.string().max(40),
  turnstileToken: z.string().max(2048),
  /** Must be true. Not a z.literal here, so a missing tick gets its own message instead of the generic 400. */
  consent: z.boolean().optional(),
});
const pad = async (started: number) => {
  const wait = SIGNUP_MIN_MS - (Date.now() - started);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
};
export const POST = route(async (req) => {
  const started = Date.now();
  assertSameOrigin(req);
  const input = await readJson(req, body);
  if (input.consent !== true) return json({ error: TEXT.consent }, { status: 400 });
  const result = await requestSignup(parsePublicId(input.publicId), { ...input, consent: true }, {
    ip: clientIp(req),
    userAgent: req.headers.get("user-agent") ?? "",
  });
  switch (result.kind) {
    case "limited":
      return tooMany(result.retryAfter, TEXT.tooMany);
    case "turnstile":
      return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
    case "invalid":
      return json({ error: result.error }, { status: 400 });
    case "refused":
      return json({ error: result.error, ...(result.held ? { held: true } : {}) }, { status: 409 });
    case "accepted":
      await pad(started);
      return json({ ok: true });
  }
});
