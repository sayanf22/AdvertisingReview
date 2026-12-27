import { z } from "zod";
import { platformAnalytics, type PlatformDays } from "@/server/analytics/platform";
import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/owner/analytics?days=7|30 (default 30): counted traffic of every shop together, for the
 * Overview → {series: [{label, views, clicks}], totals: {views, qrScans, nfcTaps, linkViews, visitors,
 * clicks, approxClicks}, top: [{userId, name, slug, views, visitors}] (5 busiest)}. Owner only.
 */
const query = z.strictObject({ days: z.enum(["7", "30"]).default("30") });

export const GET = ownerRoute({}, async (req) => {
  const { days } = readQuery(req, query);
  return json(await platformAnalytics(Number(days) as PlatformDays));
});
