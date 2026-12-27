import { LIMITS } from "../limits";
import type { CardRow } from "./lock";

/**
 * Per-card counters (plan section 9), kept on the card row itself so they survive restarts and apply
 * to every client:
 *
 * - signups_used: sign-up requests on this card (3 in total, then On hold).
 *
 * The wrong-card-code counters (code_fails_in_row, code_fails_total, locked_until) are no longer used:
 * cards have no card code (FEAT-0). Release still clears them so old values never show.
 *
 * Callers hold the card row lock (src/server/cards/lock.ts).
 */

/** Owner "release": every counter back to zero. */
export const RESET_COUNTERS = { codeFailsInRow: 0, codeFailsTotal: 0, lockedUntil: null, signupsUsed: 0 } as const;

/** True when the card has used all its sign-ups. */
export const signupLimitReached = (card: Pick<CardRow, "signupsUsed">) => card.signupsUsed >= LIMITS.signup.perCard;
