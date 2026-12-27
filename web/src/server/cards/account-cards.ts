import { and, asc, desc, eq } from "drizzle-orm";
import type { Tx } from "../db/context";
import { profiles, qrCodes } from "../db/schema";
import type { CardRow } from "./lock";

/**
 * Several cards per account (FEAT-001, plan.md section 1.1). A card is bound to one account for good
 * (qr_binding_guard), and every active card of the account opens the account's page. `profiles.qr_id`
 * is the main card: the one on My QR, and the one shared-link views and alerts are counted on.
 */

/** The account's cards, oldest first; `lock` takes their row locks (after the user's: lock order). */
export async function accountCards(tx: Tx, userId: string, opts: { lock?: boolean } = {}): Promise<CardRow[]> {
  const query = tx.select().from(qrCodes).where(eq(qrCodes.accountId, userId)).orderBy(asc(qrCodes.createdAt), asc(qrCodes.publicId));
  return opts.lock ? query.for("update") : query;
}

/**
 * Keeps the main card on an active card when there is one: if the page's card isn't active and another
 * card of the account is, the page's main card becomes the most recently changed active card. With no
 * active card the main card stays as it is (the page is offline until a card is switched on).
 * Returns the page, or null when the account has none.
 */
export async function ensureMainCard(tx: Tx, userId: string): Promise<{ profileId: string; slug: string } | null> {
  const [profile] = await tx
    .select({ id: profiles.id, slug: profiles.slug, qrId: profiles.qrId, status: qrCodes.status })
    .from(profiles)
    .innerJoin(qrCodes, eq(qrCodes.id, profiles.qrId))
    .where(eq(profiles.userId, userId));
  if (!profile) return null;
  if (profile.status !== "active") {
    const [next] = await tx
      .select({ id: qrCodes.id })
      .from(qrCodes)
      .where(and(eq(qrCodes.accountId, userId), eq(qrCodes.status, "active")))
      .orderBy(desc(qrCodes.updatedAt), asc(qrCodes.publicId))
      .limit(1);
    if (next) await tx.update(profiles).set({ qrId: next.id }).where(eq(profiles.id, profile.id));
  }
  return { profileId: profile.id, slug: profile.slug };
}
