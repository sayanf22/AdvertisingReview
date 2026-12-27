import type { qrStatus } from "../db/schema";

/**
 * Card lifecycle (docs/qr-claim-implementation-plan.md section 2, state diagram). Every status change
 * in the card code goes through `assertMove`, so a change the diagram doesn't allow fails loudly
 * instead of silently corrupting a card. The database adds its own walls (qr_binding_guard: a bound
 * card stays bound, a retired card stays retired).
 */

export type CardStatus = (typeof qrStatus.enumValues)[number];

const MOVES: Readonly<Record<CardStatus, readonly CardStatus[]>> = {
  // print file downloaded
  generated: ["in_stock"],
  // staff sells it; owner deactivates it (lost or stolen stock)
  in_stock: ["sold", "held"],
  // card code + sign-up sent; 10 wrong card codes, the sign-up limit reached, or owner deactivates it
  sold: ["claim_pending", "held"],
  // owner rejects (sign-up deleted); owner holds or 3rd rejection; owner approves
  claim_pending: ["sold", "held", "approved"],
  // user enters the approval code (src/server/auth/card-auth-plugin.ts); owner cancels an approval whose
  // code was never entered (account deleted): back to sale, or On hold after the card's last sign-up
  approved: ["active", "sold", "held"],
  // owner suspends the account; owner replaces a damaged card
  active: ["suspended", "retired"],
  // owner reactivates
  suspended: ["active"],
  // owner releases after checking (counters reset): back to sold, or to stock if it was never sold
  held: ["sold", "in_stock"],
  // final: a retired card is never bound to anyone again
  retired: [],
};

export function canMove(from: CardStatus, to: CardStatus): boolean {
  return MOVES[from].includes(to);
}

export class CardMoveError extends Error {
  name = "CardMoveError";
  constructor(
    readonly from: CardStatus,
    readonly to: CardStatus,
  ) {
    super(`card can't move from ${from} to ${to}`);
  }
}

export function assertMove(from: CardStatus, to: CardStatus): void {
  if (!canMove(from, to)) throw new CardMoveError(from, to);
}

/**
 * The one exception to the diagram (plan section 5, "replace damaged card"): an in-stock card becomes
 * the account's new active card while the old one is retired. Only `replaceCard` uses it.
 */
export function assertReplacementTarget(status: CardStatus): void {
  if (status !== "in_stock") throw new CardMoveError(status, "active");
}

/** Plain names for owner/staff messages (the console has its own labels). */
export const STATUS_NAME: Readonly<Record<CardStatus, string>> = {
  generated: "not in stock yet",
  in_stock: "in stock",
  sold: "sold",
  claim_pending: "waiting for approval",
  approved: "approved",
  active: "active",
  held: "on hold",
  suspended: "suspended",
  retired: "retired",
};
