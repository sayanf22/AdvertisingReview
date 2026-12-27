import { ownerRoute, readNoFields } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { switchCardOff } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/switch-off: this one card of a shop stops opening the page; the
 * shop's other cards keep working. Reversible with switch-on. → {ok, card: {publicId, status: "suspended"}}
 */
export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({}, async (req, ctx, owner) => {
  const publicId = await publicIdParam(ctx.params);
  await readNoFields(req);
  const result = await switchCardOff({ ownerId: owner.session.user.id, ip: owner.ip }, publicId);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, card: result.card });
});
