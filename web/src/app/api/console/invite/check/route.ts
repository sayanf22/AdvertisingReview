import { z } from "zod";
import { CONSOLE_TEXT, inviteStatus } from "@/server/console/accounts";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/console/invite/check {token} (public; console accounts D6): is this invite link still
 * good? → {ok, email, name, role}. Unknown, used and expired links get the same
 * 400 {code: "invite_invalid", error}. 20 checks and accepts per hour per network.
 */
const body = z.strictObject({ token: z.string().min(1).max(200) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const { token } = await readJson(req, body);
  const rate = await limiter("console_invite_ip", LIMITS.console.invitePerIp).consume(clientIp(req));
  if (!rate.allowed) return tooMany(rate.retryAfter);
  const status = await inviteStatus(token);
  if (status.kind !== "ok") return badRequest(CONSOLE_TEXT.inviteInvalid, { code: "invite_invalid" });
  return json({ ok: true, email: status.email, name: status.name, role: status.role });
});