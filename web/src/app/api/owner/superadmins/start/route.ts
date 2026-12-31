import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { consoleRefusal } from "@/server/console/respond";
import { startSuperadmin } from "@/server/console/otp";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/response";

/**
 * POST /api/owner/superadmins/start (superadmin; console accounts D7)
 *   {kind: "invite", name, email}  add a new superadmin (by invite), or
 *   {kind: "promote", userId}      make an active admin a superadmin.
 * Stores the action on the server and emails a 6-digit code to the acting superadmin's own address
 * (10 minutes, 5 tries, this session only). → {ok, expiresIn, resendIn}
 *   404  promote: not an active admin
 *   409  {code: "superadmin_limit" | "email_taken", error}
 *   429  {error, retryAfter} codes 60 s apart, 5 an hour
 */
const body = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("invite"), name: z.string().trim().min(1).max(120), email: z.email().max(254) }),
  z.strictObject({ kind: z.literal("promote"), userId: z.uuid() }),
]);

export const POST = ownerRoute({ superadmin: true }, async (req, _ctx, owner) => {
  const intent = await readJson(req, body);
  const actor = { ownerId: owner.session.user.id, ip: owner.ip, sessionId: owner.session.session.id, email: owner.session.user.email };
  const result = await startSuperadmin(actor, intent);
  return result.kind === "ok" ? json({ ok: true, expiresIn: result.expiresIn, resendIn: result.resendIn }) : consoleRefusal(result);
});