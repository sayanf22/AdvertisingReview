import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { cancelInvite } from "@/server/console/accounts";
import { consoleRefusal } from "@/server/console/respond";
import { json } from "@/server/http/response";

/**
 * POST /api/owner/admins/{id}/cancel-invite (superadmin + step-up; console accounts D6): cancels an open invite: the pending account is deleted and its seat freed.
 * → {ok}
 *   404  not a console account
 *   409  {code, error} wrong state, or a seat rule (last_superadmin, admin_limit, superadmin_limit)
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ superadmin: true, stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await cancelInvite({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true }) : consoleRefusal(result);
});