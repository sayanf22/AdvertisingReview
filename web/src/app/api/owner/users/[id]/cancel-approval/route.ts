import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";
import { cancelApproval } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/cancel-approval (step-up): for an approved account whose approval code
 * was never entered (mistyped email, password forgotten before the first sign-in). Deletes the account
 * so the emailed code stops working and the email is free again; the card goes back to Sold for its
 * buyer, or On hold after its last allowed sign-up. → {ok, card: {publicId, status: "sold" | "held"}}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await cancelApproval({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  return result.kind === "ok" ? json({ ok: true, card: result.card }) : refusal(result);
});
