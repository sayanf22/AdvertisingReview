import { z } from "zod";
import type { RangeDays } from "@/lib/analytics";
import { analyticsFor } from "@/server/analytics/report";
import { userRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/me/analytics?days=7|30|90 (default 7) → the `Analytics` shape of src/lib/analytics.ts for the
 * signed-in user's own page only (src/server/analytics/report.ts). Unknown parameters → 400.
 */

const query = z.strictObject({ days: z.enum(["7", "30", "90"]).optional() });

export const GET = userRoute(async (req, _ctx, user) => {
  const { days } = readQuery(req, query);
  return json(await analyticsFor(user.userId, Number(days ?? "7") as RangeDays));
});
