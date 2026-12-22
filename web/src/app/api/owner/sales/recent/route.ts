import { ownerRoute } from "@/server/auth/guard";
import { recentSales } from "@/server/cards/sell";
import { json } from "@/server/http/response";

/** GET /api/owner/sales/recent (owner or staff): my last 6 sales today. */
export const GET = ownerRoute({ staff: true }, async (_req, _ctx, owner) => json({ sales: await recentSales(owner.session.user.id) }));
