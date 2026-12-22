import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { overview } from "@/server/owner/overview";

/**
 * GET /api/owner/overview
 * → {cards: {total, byStatus}, pendingSignups, pending: [{id, email, name, businessName, createdAt}] (4 oldest),
 *    recentBatches: BatchSummary[] (4 newest)}
 */
export const GET = ownerRoute({}, async () => json(await overview()));
