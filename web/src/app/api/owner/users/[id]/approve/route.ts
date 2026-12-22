import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";
import { approveUser } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/approve (step-up): approves a pending sign-up, gives the page its address
 * and emails the 6-digit approval code (never returned here). → {ok, slug, card: {publicId}}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await approveUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  if (result.kind !== "ok") return refusal(result);
  return json({ ok: true, status: "approved", slug: result.slug, card: { publicId: result.publicId, status: "approved" } });
});
