import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { removeAccount } from "@/server/console/accounts";
import { consoleRefusal } from "@/server/console/respond";
import { json } from "@/server/http/response";

/**
 * POST /api/owner/admins/{id}/remove (superadmin + step-up; console accounts D6): removes a console account for good (anonymised, sessions and password deleted, seat freed).
 * → {ok}
 *   403  {code: "otp_required", error} the account is another superadmin: use /remove/start and the email code
 *   404  not a console account
 *   409  {code, error} wrong state, or a seat rule (last_superadmin, admin_limit, superadmin_limit)
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ superadmin: true, stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await removeAccount({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true }) : consoleRefusal(result);
});