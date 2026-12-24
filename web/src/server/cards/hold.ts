import { eq } from "drizzle-orm";
import { formatId } from "@/lib/codes";
import { audit } from "../audit";
import type { Tx } from "../db/context";
import { qrCodes } from "../db/schema";
import { alertOwners } from "../owners";
import type { CardRow } from "./lock";
import { assertMove } from "./states";

/**
 * On hold (plan section 2): the card accepts nothing until the owner checks it and releases it.
 * Reached by 10 wrong card codes, the sign-up limit, the 3rd rejection, cancelling the approval of the
 * 3rd sign-up, or the owner's "Hold card".
 */

export type HeldNotice = { publicId: string; reason: string };

export const HOLD_REASONS = {
  wrongCodes: "too many wrong card codes",
  signupLimit: "sign-up limit reached",
  thirdRejection: "third sign-up rejected",
  lastApprovalCancelled: "approval of the last allowed sign-up cancelled",
  owner: "held by the owner (suspected fraud)",
} as const;

/** Moves the locked card to `held` and audits it. Returns the notice to send after commit. */
export async function holdCard(
  tx: Tx,
  card: Pick<CardRow, "id" | "publicId" | "status">,
  reason: string,
  by: { actorId: string | null; ip?: string },
): Promise<HeldNotice> {
  assertMove(card.status, "held");
  await tx.update(qrCodes).set({ status: "held", lockedUntil: null }).where(eq(qrCodes.id, card.id));
  await audit(tx, { actorId: by.actorId, action: "card.hold", target: `qr:${card.publicId}`, ip: by.ip, meta: { reason, from: card.status } });
  return { publicId: card.publicId, reason };
}

/** Emails the owners that a card went On hold by itself (not used when the owner held it). */
export function notifyHeld(notice: HeldNotice | null | undefined): void {
  if (!notice) return;
  alertOwners("owner_card_held", { cardId: formatId(notice.publicId), reason: notice.reason });
}
