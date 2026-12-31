import { ownerRoute, readNoFields, uuidParam } from "../auth/guard";
import { json } from "../http/response";
import { startSuperadmin } from "./otp";
import { consoleRefusal } from "./respond";

/**
 * POST /api/owner/admins/{id}/{promote|disable|remove|demote}/start (superadmin; console accounts D7):
 * stores the change for the account {id} (taken only from the URL; no body) and emails a 6-digit code
 * to the acting superadmin (10 minutes, 5 tries, this session only). POST /api/owner/superadmins/confirm
 * with the code runs it. → {ok, expiresIn, resendIn}
 *   404  unknown id, a shop account, or (promote) not an active admin
 *   409  {code: "superadmin_limit", error} promote with both seats taken;
 *        {code: "state", error} disable, remove, demote: the account isn't another superadmin
 *   429  {error, retryAfter} codes 60 s apart, 5 an hour
 */
export function codeStartRoute(kind: "promote" | "disable" | "remove" | "demote") {
  return ownerRoute<{ params: Promise<{ id: string }> }>({ superadmin: true }, async (req, ctx, owner) => {
    const userId = await uuidParam(ctx.params);
    await readNoFields(req);
    const actor = { ownerId: owner.session.user.id, ip: owner.ip, sessionId: owner.session.session.id, email: owner.session.user.email };
    const result = await startSuperadmin(actor, { kind, userId });
    return result.kind === "ok" ? json({ ok: true, expiresIn: result.expiresIn, resendIn: result.resendIn }) : consoleRefusal(result);
  });
}
