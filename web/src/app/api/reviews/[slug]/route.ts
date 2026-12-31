import { z } from "zod";
import { readCookie } from "@/server/http/cookies";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { json, notFound, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { submitRating } from "@/server/reviews/rate";
import { PAGE_COOKIE } from "@/server/scan/unknown-slugs";
import { TURNSTILE_REQUIRED } from "@/server/turnstile";

/**
 * POST /api/reviews/{slug} {stars, message?, turnstileToken} (star rating block on Business and QR Menu
 * pages; rules in src/server/reviews/rate.ts)
 *   stars           1-5 (integer)
 *   message         1-3 stars only: the visitor's note, at most 500 characters (newlines and tabs allowed,
 *                   other control characters refused; trimmed, empty = none). With 4-5 stars: 400.
 *   turnstileToken  required on every rating (action "page_rating")
 *
 *   200 {ok: true, redirect: string | null}  4-5 stars: recorded; redirect = the shop's Google review link
 *                                            from the published page, or null when it has none
 *   200 {ok: true}                           1-3 stars: recorded with the note
 *   400 {code: "turnstile_required", error}  send again with a fresh Turnstile token
 *   400 {error}                              invalid body (unknown fields included)
 *   403                                      cross-site request
 *   404                                      no live Business or QR Menu page with the star rating on at this
 *                                            address (counted toward the network's unknown-address limit), or
 *                                            the network is over it and the visit has no page marker
 *   429 {error, retryAfter}                  5 per page and visitor per 10 min, or 60 per network per hour
 *
 * A second rating by the same visitor on the same page within 10 minutes gets the same answer and is not
 * stored; bots and link previews get the normal answer and nothing is stored.
 */

type Ctx = { params: Promise<{ slug: string }> };

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const MAX_BYTES = 6 * 1024;

const body = z
  .strictObject({
    stars: z.number().int().min(1).max(5),
    message: z
      .string()
      .max(LIMITS.reviews.messageMax)
      .refine((v) => !CONTROL.test(v), "control characters")
      .optional(),
    turnstileToken: z.string().max(2048).optional(),
  })
  .refine((v) => v.message === undefined || v.stars <= 3, "A note goes only with 1 to 3 stars.");

export const POST = route<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const { slug } = await ctx.params;
  const input = await readJson(req, body, MAX_BYTES);
  const result = await submitRating(slug, input, clientIp(req), req.headers.get("user-agent") ?? "", req.headers, readCookie(req, PAGE_COOKIE));
  switch (result.kind) {
    case "ok":
      return json(result.stars >= 4 ? { ok: true, redirect: result.redirect } : { ok: true });
    case "not_found":
      return notFound();
    case "turnstile":
      return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
    case "limited":
      return tooMany(result.retryAfter, result.error);
  }
});
