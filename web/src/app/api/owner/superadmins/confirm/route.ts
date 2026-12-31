import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { consoleRefusal } from "@/server/console/respond";
import { confirmSuperadmin, otpConfirmIp } from "@/server/console/otp";
import { readJson } from "@/server/http/request";
import { badRequest, json, tooMany } from "@/server/http/response";

/**
 * POST /api/owner/superadmins/confirm {code} (superadmin; console accounts D7): the code emailed by
 * /api/owner/superadmins/start or /api/owner/admins/{id}/{promote|disable|remove|demote}/start. The right
 * code runs the stored action; disable, remove and demote then email the account and every active superadmin.
 * → {ok, action: "invite" | "promote" | "disable" | "remove" | "demote", id}
 *   400  {code: "otp_wrong", error, triesLeft} | {code: "otp_dead" | "otp_invalid", error}
 *   409  {code: "superadmin_limit" | "email_taken" | "state", error}
 *   429  10 tries per 15 minutes per network
 */
const body = z.strictObject({ code: z.string().max(32) });

export const POST = ownerRoute({ superadmin: true }, async (req, _ctx, owner) => {
  const { code } = await readJson(req, body);
  const rate = await otpConfirmIp().consume(owner.ip);
  if (!rate.allowed) return tooMany(rate.retryAfter, "Too many tries from this network. Please try again later.");
  const actor = { ownerId: owner.session.user.id, ip: owner.ip, sessionId: owner.session.session.id, email: owner.session.user.email };
  const result = await confirmSuperadmin(actor, code);
  if (result.kind === "ok") return json({ ok: true, action: result.action, id: result.userId });
  if (result.kind === "code") {
    return badRequest(result.error, { code: result.code, ...(result.triesLeft !== undefined ? { triesLeft: result.triesLeft } : {}) });
  }
  return consoleRefusal(result);
});