import { userRoute } from "@/server/auth/guard";
import { notFound, json } from "@/server/http/response";
import { accountOf } from "@/server/profiles/account";

/**
 * GET /api/me → the signed-in user's account (the `Account` shape of src/lib/types.ts, demo-only fields
 * removed): {email, ownerName, businessName, phone?, businessSlug?, qrId?, kind?, status, activatedAt?,
 * source: "request", createdAt}. 401 without an activated user session.
 */
export const GET = userRoute(async (_req, _ctx, user) => {
  const account = await accountOf(user.userId);
  return account ? json(account) : notFound();
});
