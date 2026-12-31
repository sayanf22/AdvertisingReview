import { z } from "zod";
import { audit } from "@/server/audit";
import { requireConsole } from "@/server/auth/session";
import { countStepUpFailure, recordStepUp, STEP_UP_LOCKED, stepUpLock, verifyStepUpPassword } from "@/server/auth/step-up";
import { withOwner } from "@/server/db/context";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/owner/step-up {password} (D21, console accounts D3): the console account's password
 * unlocks sensitive actions (generate batch, approve, resend code, export, replace card, add passkey,
 * role changes) for LIMITS.ownerLogin.stepUpSeconds on this session. 404 without a console session.
 * 5 checks per 15 minutes per network; 10 wrong per hour per account lock it for an hour and email
 * the account.
 */

const body = z.strictObject({ password: z.string().min(1).max(128) });

export const POST = route(async (req) => {
  // Same order as ownerRoute (D4): no console session → 404, then same origin → 403.
  const owner = await requireConsole(req.headers);
  assertSameOrigin(req);
  const ip = clientIp(req);
  const { password } = await readJson(req, body);
  const perIp = limiter("owner_stepup_ip", LIMITS.ownerLogin.stepUpPerIp);
  // Counted before the check, so parallel requests can't all pass it; given back unless the password was wrong.
  const attempt = await perIp.consume(ip);
  if (!attempt.allowed) return tooMany(attempt.retryAfter);
  const lock = await stepUpLock(owner.user.id);
  if (lock.over) {
    await perIp.reward(ip);
    return tooMany(lock.retryAfter, STEP_UP_LOCKED);
  }

  if (!(await verifyStepUpPassword(owner.user.id, password))) {
    await countStepUpFailure(owner.user.id);
    return badRequest("That password isn't right.");
  }
  await perIp.reward(ip);
  await recordStepUp(owner.session.id, owner.user.id);
  await withOwner((tx) => audit(tx, { actorId: owner.user.id, action: "owner.step_up", target: `user:${owner.user.id}`, ip }));
  return json({ ok: true, validFor: LIMITS.ownerLogin.stepUpSeconds });
});