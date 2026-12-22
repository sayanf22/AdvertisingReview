import { eq } from "drizzle-orm";
import type { Tx } from "../db/context";
import { qrCodes } from "../db/schema";

/**
 * Row locks for card changes (plan section 4: every step runs in one transaction with the card row
 * locked, `SELECT … FOR UPDATE`). Two requests on the same card are serialised: the second one sees
 * the first one's result and re-checks the state.
 *
 * Lock order when several rows are involved (same as the approval-code check in
 * src/server/auth/card-auth-plugin.ts): users → approval_codes → claims → qr_codes.
 */

export type CardRow = typeof qrCodes.$inferSelect;

/** The card with this canonical public id, locked for this transaction; null when unknown. */
export async function lockCard(tx: Tx, publicId: string): Promise<CardRow | null> {
  const [row] = await tx.select().from(qrCodes).where(eq(qrCodes.publicId, publicId)).for("update");
  return row ?? null;
}

export async function lockCardById(tx: Tx, id: string): Promise<CardRow | null> {
  const [row] = await tx.select().from(qrCodes).where(eq(qrCodes.id, id)).for("update");
  return row ?? null;
}
