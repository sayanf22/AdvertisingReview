import { z } from "zod";
import { sendAlert } from "@/server/alerts/send";
import { readCookie } from "@/server/http/cookies";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, notFound, route, tooMany } from "@/server/http/response";
import { PAGE_COOKIE } from "@/server/scan/unknown-slugs";
import { TURNSTILE_REQUIRED } from "@/server/turnstile";

/**
 * POST /api/alerts/{slug} {message, turnstileToken?} (Gaadi Hatao, D28; rules in src/server/alerts/send.ts)
 *   message         index into the page's vehicle.messages (0-5)
 *   turnstileToken  required from the 2nd alert per car and network (action "vehicle_alert")
 *
 *   200 {ok: true, delivered}                recorded; delivered = the alert email to the owner is queued
 *                                            (false: address bounced, daily alert email budget used, or
 *                                            queue error; the page then suggests calling the driver)
 *   400 {code: "turnstile_required", error}  send again with a fresh Turnstile token
 *   400 {error}                              no such message
 *   404                                      no live Gaadi Hatao page at this address (counted toward the
 *                                            network's unknown-address limit), or the network is over it
 *                                            and the visit has no page marker for this car (a card scan
 *                                            or the page's robot check sets one)
 *   429 {error, retryAfter}                  3 per car per network per 10 min, or 30 per car per day
 */

type Ctx = { params: Promise<{ slug: string }> };

const body = z.strictObject({ message: z.number().int().min(0).max(5), turnstileToken: z.string().max(2048).optional() });

export const POST = route<Ctx>(async (req, ctx) => {
  assertSameOrigin(req);
  const { slug } = await ctx.params;
  const input = await readJson(req, body);
  const result = await sendAlert(slug, input, clientIp(req), readCookie(req, PAGE_COOKIE));
  switch (result.kind) {
    case "ok":
      return json({ ok: true, delivered: result.delivered });
    case "not_found":
      return notFound();
    case "bad_message":
      return badRequest();
    case "turnstile":
      return json({ ...TURNSTILE_REQUIRED }, { status: 400 });
    case "limited":
      return tooMany(result.retryAfter, result.error);
  }
});
