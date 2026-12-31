import { z } from "zod";
import { audit } from "@/server/audit";
import { requireConsole } from "@/server/auth/session";
import { countSecondFactorFailure, recordStepUp, SECOND_FACTOR_LOCKED, secondFactorLock, verifyOwnerTotp } from "@/server/auth/step-up";
import { withOwner } from "@/server/db/context";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/owner/step-up {code} (D21): a fresh authenticator code unlocks sensitive owner actions
 * (approve, resend code, export, print file, replace card, add passkey) for
 * LIMITS.ownerLogin.stepUpSeconds on this session. A code (time-step) already used for sign-in or an
 * earlier step-up is refused. 404 without an owner session.
 */

const body = z.strictObject({ code: z.string().min(6).max(12) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const owner = await requireConsole(req.headers);
  const ip = clientIp(req);
  const { code } = await readJson(req, body);
  const perIp = limiter("owner_2fa_ip", LIMITS.ownerLogin.twoFactorPerIp);
  // Counted before the check, so parallel requests can't all pass it; given back unless the code was wrong.
  const attempt = await perIp.consume(ip);
  if (!attempt.allowed) return tooMany(attempt.retryAfter);
  // Shared with the sign-in second factor: 10 wrong codes an hour, from any network, lock it.
  const lock = await secondFactorLock(owner.user.id);
  if (lock.over) {
    await perIp.reward(ip);
    return tooMany(lock.retryAfter, SECOND_FACTOR_LOCKED);
  }

  if (!(await verifyOwnerTotp(owner.user.id, code))) {
    await countSecondFactorFailure(owner.user.id);
    return badRequest("That code isn't right. Check your authenticator app and try again.");
  }
  await perIp.reward(ip);
  await recordStepUp(owner.session.id, owner.user.id);
  await withOwner((tx) => audit(tx, { actorId: owner.user.id, action: "owner.step_up", target: `user:${owner.user.id}`, ip }));
  return json({ ok: true, validFor: LIMITS.ownerLogin.stepUpSeconds });
});
