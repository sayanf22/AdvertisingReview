import { ownerRoute, readNoFields } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { releaseCard } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/release: On hold → Sold (or In stock if it was never sold), counters
 * reset. → {ok, card: {publicId, status}}
 */
export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({}, async (req, ctx, owner) => {
  const publicId = await publicIdParam(ctx.params);
  await readNoFields(req);
  const result = await releaseCard({ ownerId: owner.session.user.id, ip: owner.ip }, publicId);
  return result.kind === "ok" ? json({ ok: true, card: result.card }) : refusal(result);
});
