import { ownerRoute, readNoFields } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { deactivateCard } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/deactivate: an In stock or Sold card goes On hold, so it can't be
 * sold or set up. /release activates it again. Cards with an account are suspended through
 * /api/owner/users/{id}/suspend. → {ok, card: {publicId, status: "held"}}
 */
export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({}, async (req, ctx, owner) => {
  const publicId = await publicIdParam(ctx.params);
  await readNoFields(req);
  const result = await deactivateCard({ ownerId: owner.session.user.id, ip: owner.ip }, publicId);
  return result.kind === "ok" ? json({ ok: true, card: result.card }) : refusal(result);
});
