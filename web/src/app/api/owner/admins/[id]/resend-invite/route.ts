import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { resendInvite } from "@/server/console/accounts";
import { consoleRefusal } from "@/server/console/respond";
import { json } from "@/server/http/response";

/**
 * POST /api/owner/admins/{id}/resend-invite (superadmin + step-up; console accounts D6): a new invite link for an invited console account; the old link stops working. Once a minute, 5 a day.
 * → {ok}
 *   429  {error, retryAfter} too soon
 *   404  not a console account
 *   409  {code, error} wrong state, or a seat rule (last_superadmin, admin_limit, superadmin_limit)
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ superadmin: true, stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await resendInvite({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true }) : consoleRefusal(result);
});