import { and, desc, eq, gte, sql } from "drizzle-orm";
import { audit } from "../audit";
import { withOwner } from "../db/context";
import { batches, qrCodes } from "../db/schema";
import { batchCode } from "./codes";
import { lockCard } from "./lock";
import { assertMove, type CardStatus } from "./states";

/**
 * Sale at the counter (plan section 4 step 0): staff or owner scan the card, it becomes Sold. Only a
 * Sold card accepts its card code, so a card on the shelf can't be set up even if its panel is scratched.
 */

/** "Today" for the shop's Sell screen. */
export const SHOP_TIME_ZONE = "Asia/Kolkata";
const RECENT_SALES = 6;

export type SoldCard = { publicId: string; status: CardStatus; soldAt: Date | null; batch: { id: string; code: string; name: string } };
export type SellResult = { kind: "ok"; card: SoldCard } | { kind: "unknown" } | { kind: "state"; status: CardStatus };

export function sellCard(seller: { id: string; ip: string }, publicId: string): Promise<SellResult> {
  return withOwner(async (tx): Promise<SellResult> => {
    const card = await lockCard(tx, publicId);
    if (!card) return { kind: "unknown" };
    if (card.status !== "in_stock") return { kind: "state", status: card.status };
    assertMove(card.status, "sold");
    const [updated] = await tx
      .update(qrCodes)
      .set({ status: "sold", soldAt: sql`now()`, soldBy: seller.id })
      .where(eq(qrCodes.id, card.id))
      .returning({ soldAt: qrCodes.soldAt });
    const [batch] = await tx.select().from(batches).where(eq(batches.id, card.batchId));
    await audit(tx, { actorId: seller.id, action: "card.sell", target: `qr:${card.publicId}`, ip: seller.ip, meta: { batch: batch ? batchCode(batch.seq) : null } });
    return {
      kind: "ok",
      card: {
        publicId: card.publicId,
        status: "sold",
        soldAt: updated?.soldAt ?? null,
        batch: { id: card.batchId, code: batch ? batchCode(batch.seq) : "", name: batch?.name ?? "" },
      },
    };
  });
}

/** The seller's last sales since midnight (shop time), newest first. */
export function recentSales(sellerId: string): Promise<SoldCard[]> {
  return withOwner(async (tx) => {
    const rows = await tx
      .select({ publicId: qrCodes.publicId, status: qrCodes.status, soldAt: qrCodes.soldAt, batchId: batches.id, seq: batches.seq, name: batches.name })
      .from(qrCodes)
      .innerJoin(batches, eq(batches.id, qrCodes.batchId))
      .where(
        and(
          eq(qrCodes.soldBy, sellerId),
          gte(qrCodes.soldAt, sql`(date_trunc('day', now() at time zone ${SHOP_TIME_ZONE}) at time zone ${SHOP_TIME_ZONE})`),
        ),
      )
      .orderBy(desc(qrCodes.soldAt))
      .limit(RECENT_SALES);
    return rows.map((r) => ({ publicId: r.publicId, status: r.status, soldAt: r.soldAt, batch: { id: r.batchId, code: batchCode(r.seq), name: r.name } }));
  });
}
