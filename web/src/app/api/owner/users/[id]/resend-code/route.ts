import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";
import { resendApprovalCode } from "@/server/owner/users";

/**
 * POST /api/owner/users/{id}/resend-code (step-up): emails a new approval code; the old one stops
 * working. 1 per minute and 5 per day per account. → {ok, waitFor} | 429 {error, waitFor}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await resendApprovalCode({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  switch (result.kind) {
    case "ok":
      return json({ ok: true, waitFor: result.waitFor });
    case "wait":
      return json(
        { error: result.error, waitFor: result.waitFor, retryAfter: result.waitFor },
        { status: 429, headers: { "Retry-After": String(result.waitFor) } },
      );
    default:
      return refusal(result);
  }
});
