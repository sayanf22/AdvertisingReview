import { z } from "zod";
import { acceptInvite, CONSOLE_TEXT } from "@/server/console/accounts";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/console/invite/accept {token, password} (public; console accounts D6): sets the password
 * of an invited console account (15-128 characters, breached-password check, Argon2id). The account
 * becomes active; no session is created, the person signs in next. → {ok}
 *   400  {code: "invite_invalid", error} unknown, used or expired link (same answer for all)
 *   400  {code: "password_rejected", error} the password policy refused it (5 of these expire the link;
 *        a breached-password check outage doesn't count)
 */
const body = z.strictObject({ token: z.string().min(1).max(200), password: z.string().min(1).max(128) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const ip = clientIp(req);
  const { token, password } = await readJson(req, body);
  const rate = await limiter("console_invite_ip", LIMITS.console.invitePerIp).consume(ip);
  if (!rate.allowed) return tooMany(rate.retryAfter);
  const result = await acceptInvite(token, password, ip);
  if (result.kind === "ok") return json({ ok: true });
  if (result.kind === "password") return badRequest(result.error, { code: "password_rejected" });
  return badRequest(CONSOLE_TEXT.inviteInvalid, { code: "invite_invalid" });
});