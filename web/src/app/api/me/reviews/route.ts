import { z } from "zod";
import { userRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { readQuery } from "@/server/owner/respond";
import { reviewsFor } from "@/server/reviews/report";

/**
 * GET /api/me/reviews[?before=<id>] → the `ReviewsPage` shape of src/lib/reviews.ts for the signed-in
 * shop's own page only (src/server/reviews/report.ts):
 *   {summary?: {total, average: number | null, counts: {1..5}}, feedback: [{id, stars, message, createdAt}], next}
 * `summary` only on the first page (no `before`); `feedback` = 1-3 star ratings, newest first, 20 per page;
 * `next` = the `before` value of the next page, or null. Unknown parameters → 400; no session → 401.
 */

const query = z.strictObject({ before: z.string().regex(/^\d{1,18}$/).optional() });

export const GET = userRoute(async (req, _ctx, user) => {
  const { before } = readQuery(req, query);
  return json(await reviewsFor(user.userId, before === undefined ? undefined : Number(before)));
});
