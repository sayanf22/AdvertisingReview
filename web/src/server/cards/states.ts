import type { qrStatus } from "../db/schema";

/**
 * Card lifecycle (docs/qr-claim-implementation-plan.md section 2, state diagram). Every status change
 * in src/server goes through `assertMove`, so a change the diagram doesn't allow fails loudly
 * instead of silently corrupting a card. The database adds its own walls (qr_binding_guard: a bound
 * card stays bound, a retired card stays retired).
 */

export type CardStatus = (typeof qrStatus.enumValues)[number];

const MOVES: Readonly<Record<CardStatus, readonly CardStatus[]>> = {
  // the owner marks the printed batch in stock
  generated: ["in_stock"],
  // sign-up sent (there is no card code and no sale step: owner approval is the gate); the sign-up
  // limit reached, or the owner deactivates it (lost or stolen stock)
  in_stock: ["claim_pending", "held"],
  // legacy: cards sold before FEAT-0 (drizzle/0005 moved them to in_stock); treated exactly like in_stock
  sold: ["claim_pending", "held", "in_stock"],
  // owner rejects (sign-up deleted): back in stock; owner holds or 3rd rejection; owner approves
  claim_pending: ["in_stock", "held", "approved"],
  // user enters the approval code (src/server/auth/card-auth-plugin.ts); owner cancels an approval whose
  // code was never entered (account deleted): back in stock, or On hold after the card's last sign-up
  approved: ["active", "in_stock", "held"],
  // owner suspends the account or switches this one card off (switched_off_at set, FEAT-001)
  active: ["suspended", "retired"],
  // owner reactivates the account, or switches the card back on; or the owner erases the account after
  // its deletion request (src/server/owner/erase.ts): every card of it is retired for good
  suspended: ["active", "retired"],
  // owner releases after checking (counters reset): back in stock
  held: ["in_stock"],
  // final: a retired card is never bound to anyone again
  retired: [],
};

/** Statuses in which anyone holding the card can send a sign-up request (`sold` is legacy, see above). */
export const READY_FOR_SETUP: readonly CardStatus[] = ["in_stock", "sold"];

export const isReadyForSetup = (status: CardStatus) => READY_FOR_SETUP.includes(status);

/** Counts per status for the console: legacy `sold` cards are counted as `in_stock`. Changes `counts`. */
export function foldLegacySold<T extends Partial<Record<CardStatus, number>>>(counts: T): T {
  const sold = counts.sold ?? 0;
  if (sold > 0) Object.assign(counts, { in_stock: (counts.in_stock ?? 0) + sold, sold: 0 });
  return counts;
}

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
 * The one exception to the diagram (plan section 5, "replace damaged card"; FEAT-001 several cards per
 * account): an in-stock card becomes an active card of an existing account. Only `replaceCard` and
 * `addStockCard` (src/server/owner/codes.ts) use it.
 */
export function assertReplacementTarget(status: CardStatus): void {
  if (!isReadyForSetup(status)) throw new CardMoveError(status, "active");
}

/** Plain names for owner messages (the console has its own labels). */
export const STATUS_NAME: Readonly<Record<CardStatus, string>> = {
  generated: "not in stock yet",
  in_stock: "in stock",
  sold: "in stock",
  claim_pending: "waiting for approval",
  approved: "approved",
  active: "active",
  held: "on hold",
  suspended: "suspended",
  retired: "retired",
};
