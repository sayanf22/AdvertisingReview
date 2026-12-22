import { z } from "zod";
import { audit } from "@/server/audit";
import { requireOwner } from "@/server/auth/session";
import { recordStepUp, verifyOwnerTotp } from "@/server/auth/step-up";
import { withOwner } from "@/server/db/context";
import { clientIp } from "@/server/http/ip";
import { assertSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { badRequest, json, route, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/owner/step-up {code} (D21): a fresh authenticator code unlocks sensitive owner actions
 * (approve, resend code, export, print file, re-issue codes, replace card, add passkey) for
 * LIMITS.ownerLogin.stepUpSeconds on this session. A code (time-step) already used for sign-in or an
 * earlier step-up is refused. 404 without an owner session.
 */

const body = z.strictObject({ code: z.string().min(6).max(12) });

export const POST = route(async (req) => {
  assertSameOrigin(req);
  const owner = await requireOwner(req.headers);
  const ip = clientIp(req);
  const perIp = limiter("owner_2fa_ip", LIMITS.ownerLogin.twoFactorPerIp);
  const over = await perIp.isOver(ip);
  if (over.over) return tooMany(over.retryAfter);
  const { code } = await readJson(req, body);

  if (!(await verifyOwnerTotp(owner.user.id, code))) {
    await perIp.consume(ip);
    return badRequest("That code isn't right. Check your authenticator app and try again.");
  }
  await recordStepUp(owner.session.id, owner.user.id);
  await withOwner((tx) => audit(tx, { actorId: owner.user.id, action: "owner.step_up", target: `user:${owner.user.id}`, ip }));
  return json({ ok: true, validFor: LIMITS.ownerLogin.stepUpSeconds });
});
