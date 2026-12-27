import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";
import { rejectUser } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/reject: deletes the pending sign-up (user, credential, claim) so the buyer
 * can sign up again; the card goes back In stock, or On hold after its last allowed sign-up.
 * → {ok, card: {publicId, status: "in_stock" | "held"}}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await rejectUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true, card: result.card }) : refusal(result);
});
