import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { consoleRefusal } from "@/server/console/respond";
import { startSuperadmin } from "@/server/console/otp";
import { json } from "@/server/http/response";
/**
 * POST /api/owner/admins/{id}/promote/start (superadmin; console accounts D7): make the active admin
 * {id} a superadmin. The target comes only from the URL. Stores the action on the server and emails a
 * 6-digit code to the acting superadmin's own address (10 minutes, 5 tries, this session only);
 * POST /api/owner/superadmins/confirm with the code runs it. → {ok, expiresIn, resendIn}
 *   404  not an active admin
 *   409  {code: "superadmin_limit", error}
 *   429  {error, retryAfter} codes 60 s apart, 5 an hour
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ superadmin: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const actor = { ownerId: owner.session.user.id, ip: owner.ip, sessionId: owner.session.session.id, email: owner.session.user.email };
  const result = await startSuperadmin(actor, { kind: "promote", userId });
  return result.kind === "ok" ? json({ ok: true, expiresIn: result.expiresIn, resendIn: result.resendIn }) : consoleRefusal(result);
});
