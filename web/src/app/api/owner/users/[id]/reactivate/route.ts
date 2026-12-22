import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { refusal } from "@/server/owner/respond";
import { reactivateUser } from "@/server/owner/users";

/** POST /api/owner/users/{id}/reactivate: a suspended account and its card work again. → {ok, status: "approved", cards} */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await reactivateUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId });
  return json({ ok: true, status: result.status, cards: result.publicIds });
});
