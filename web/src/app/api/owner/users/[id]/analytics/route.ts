import { z } from "zod";
import type { RangeDays } from "@/lib/analytics";
import { ownerAnalyticsFor } from "@/server/analytics/report";
import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { json, notFound } from "@/server/http/response";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/owner/users/{id}/analytics?days=7|30|90 (default 30): one shop's numbers, in the same
 * `Analytics` shape the shop sees on its own dashboard. 404 for unknown ids and accounts that aren't
 * shops. Owner only.
 */
const query = z.strictObject({ days: z.enum(["7", "30", "90"]).default("30") });

export const GET = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx) => {
  const userId = await uuidParam(ctx.params);
  const { days } = readQuery(req, query);
  const data = await ownerAnalyticsFor(userId, Number(days) as RangeDays);
  return data ? json(data) : notFound();
});
