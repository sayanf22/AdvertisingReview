import { ownerRoute, readNoFields } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { switchCardOn } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/switch-on: a switched-off card opens the shop's page again. 409 while
 * the account is suspended ("Activate the account first in Users."). → {ok, card: {publicId, status: "active"}}
 */
export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({}, async (req, ctx, owner) => {
  const publicId = await publicIdParam(ctx.params);
  await readNoFields(req);
  const result = await switchCardOn({ ownerId: owner.session.user.id, ip: owner.ip }, publicId);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, card: result.card });
});
