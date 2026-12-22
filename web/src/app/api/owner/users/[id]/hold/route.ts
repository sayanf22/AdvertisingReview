import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";
import { holdUser } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/hold (suspected fraud): the pending sign-up is rejected (kept for the
 * record, can't sign in) and the card goes On hold until the owner releases it.
 * → {ok, card: {publicId, status: "held"}}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await holdUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true, card: result.card }) : refusal(result);
});
