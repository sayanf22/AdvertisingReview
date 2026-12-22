import { eq } from "drizzle-orm";
import type { Tx } from "../db/context";
import { qrCodes } from "../db/schema";
import { LIMITS } from "../limits";
import type { CardRow } from "./lock";

/**
 * Per-card counters (plan section 4 step 2, section 9), kept on the card row itself so they survive
 * restarts and apply to every client:
 *
 * - code_fails_in_row: wrong card codes since the last right one; 5 → locked for 30 minutes. When the
 *   lock has run out, the next attempt starts a fresh run of 5.
 * - code_fails_total: wrong card codes ever; 10 → On hold (the caller holds the card and emails the owner).
 * - signups_used: sign-up requests on this card (3 in total, then On hold).
 *
 * Callers hold the card row lock (src/server/cards/lock.ts).
 */

export type WrongCode = { kind: "wrong"; triesLeft: number } | { kind: "locked"; lockedFor: number } | { kind: "hold" };

/** Seconds the card stays locked, or 0. */
export function lockedFor(card: Pick<CardRow, "lockedUntil">, now = Date.now()): number {
  if (!card.lockedUntil) return 0;
  return Math.max(0, Math.ceil((card.lockedUntil.getTime() - now) / 1000));
}

/** Counts one wrong card code. `hold` means the total limit is reached: the caller holds the card. */
export async function recordWrongCode(tx: Tx, card: CardRow, now = Date.now()): Promise<WrongCode> {
  const { failsInRow, failsToHold, lockSeconds } = LIMITS.cardCode;
  const lockExpired = card.lockedUntil !== null && card.lockedUntil.getTime() <= now;
  const inRow = (lockExpired ? 0 : card.codeFailsInRow) + 1;
  const total = card.codeFailsTotal + 1;

  if (total >= failsToHold) {
    await tx.update(qrCodes).set({ codeFailsInRow: inRow, codeFailsTotal: total, lockedUntil: null }).where(eq(qrCodes.id, card.id));
    return { kind: "hold" };
  }
  if (inRow >= failsInRow) {
    await tx
      .update(qrCodes)
      .set({ codeFailsInRow: inRow, codeFailsTotal: total, lockedUntil: new Date(now + lockSeconds * 1000) })
      .where(eq(qrCodes.id, card.id));
    return { kind: "locked", lockedFor: lockSeconds };
  }
  await tx
    .update(qrCodes)
    .set({ codeFailsInRow: inRow, codeFailsTotal: total, lockedUntil: lockExpired ? null : card.lockedUntil })
    .where(eq(qrCodes.id, card.id));
  return { kind: "wrong", triesLeft: failsInRow - inRow };
}

/** The right code: the run of wrong codes starts again (the total stays). */
export async function resetCodeRun(tx: Tx, card: CardRow): Promise<void> {
  if (card.codeFailsInRow === 0 && card.lockedUntil === null) return;
  await tx.update(qrCodes).set({ codeFailsInRow: 0, lockedUntil: null }).where(eq(qrCodes.id, card.id));
}

/** Owner "release": every counter back to zero. */
export const RESET_COUNTERS = { codeFailsInRow: 0, codeFailsTotal: 0, lockedUntil: null, signupsUsed: 0 } as const;

/** True when the card has used all its sign-ups. */
export const signupLimitReached = (card: Pick<CardRow, "signupsUsed">) => card.signupsUsed >= LIMITS.signup.perCard;
