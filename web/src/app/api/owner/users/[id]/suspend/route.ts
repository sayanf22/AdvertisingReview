import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { refusal } from "@/server/owner/respond";
import { suspendUser } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/suspend: the account is paused, every session ends now, its card stops
 * opening the page and the page shows "no longer active". → {ok, status: "suspended", cards: [publicId]}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await suspendUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId });
  return json({ ok: true, status: result.status, cards: result.publicIds });
});
