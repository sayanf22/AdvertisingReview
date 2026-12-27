import { createOTP } from "@better-auth/utils/otp";
import { symmetricDecrypt } from "better-auth/crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { config } from "../config";
import { safeEqual } from "../crypto";
import { withSystem } from "../db/context";
import { ownerStepUps, totpLastStep, twoFactors } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { fail } from "../http/response";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import { findAccountById } from "./accounts";
import { isStaffRole } from "./session-policy";

/**
 * Owner TOTP helpers and step-up (D21).
 *
 * - The TOTP secret is the one Better Auth's twoFactor plugin stores (encrypted with
 *   BETTER_AUTH_SECRET by `symmetricEncrypt`; the owner CLI writes the same format).
 * - A code is accepted for the current 30-second step or one step either side (Better Auth's window).
 * - Every accepted code claims its time-step in totp_last_step: a step is never accepted twice, for
 *   sign-in or step-up (replay protection). The claim is one atomic upsert, so two parallel requests
 *   with the same code cannot both pass.
 * - Step-up: a fresh code within the last LIMITS.ownerLogin.stepUpSeconds for this session.
 *   Required for generate batch, approve, resend code, export, print file, replace card, add passkey.
 */

const PERIOD = 30;
const DIGITS = 6;
const WINDOW = 1;

export const STEP_UP_REQUIRED = { code: "step_up_required", error: "Enter the code from your authenticator app to continue." } as const;

/** The plain TOTP secret of a user, or null when two-factor isn't set up. */
export async function loadTotpSecret(userId: string): Promise<string | null> {
  const rows = await withSystem((tx) =>
    tx.select({ secret: twoFactors.secret, verified: twoFactors.verified }).from(twoFactors).where(eq(twoFactors.userId, userId)).limit(1),
  );
  const row = rows[0];
  if (!row || row.verified === false) return null;
  const plain = await symmetricDecrypt({ key: config().BETTER_AUTH_SECRET, data: row.secret });
  return plain;
}

/** The time-step the code belongs to (current ±1), or null when it matches none. */
export async function matchTotpStep(secret: string, code: string, now = Date.now()): Promise<number | null> {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits)) return null;
  const otp = createOTP(secret, { digits: DIGITS, period: PERIOD });
  const current = Math.floor(now / 1000 / PERIOD);
  let matched: number | null = null;
  // Check every candidate (no early exit) so timing does not depend on which step matched.
  for (let step = current - WINDOW; step <= current + WINDOW; step++) {
    const expected = await otp.hotp(step);
    if (safeEqual(Buffer.from(expected), Buffer.from(digits)) && matched === null) matched = step;
  }
  return matched;
}

/** Claims the step for this user; false when this or a later step was already used (replay). */
export async function claimTotpStep(userId: string, step: number): Promise<boolean> {
  const rows = await withSystem((tx) =>
    tx
      .insert(totpLastStep)
      .values({ userId, lastStep: step })
      .onConflictDoUpdate({
        target: totpLastStep.userId,
        set: { lastStep: step, updatedAt: sql`now()` },
        setWhere: sql`${totpLastStep.lastStep} < ${step}`,
      })
      .returning({ userId: totpLastStep.userId }),
  );
  return rows.length === 1;
}

/** Full check for step-up: right code for the current window and not used before. */
export async function verifyOwnerTotp(userId: string, code: string): Promise<boolean> {
  const secret = await loadTotpSecret(userId);
  if (!secret) return false;
  const step = await matchTotpStep(secret, code);
  if (step === null) return false;
  return claimTotpStep(userId, step);
}

/** The answer while an account's second factor is locked (sign-in and step-up). */
export const SECOND_FACTOR_LOCKED = "Too many wrong codes. This account is locked for a while.";

/**
 * Wrong second-factor codes per account, from any network: sign-in TOTP, backup codes and step-up
 * share one counter (the per-IP limit alone is weak against address rotation).
 */
const secondFactorAccount = () => limiter("owner_2fa_account", LIMITS.ownerLogin.twoFactorPerAccount);

/** Is this account's second factor locked? (Does not count.) */
export function secondFactorLock(userId: string) {
  return secondFactorAccount().isOver(userId);
}

/**
 * Counts one wrong code for this account. The last one the rule allows locks the second factor for
 * LIMITS.ownerLogin.lockSeconds and emails the account: the password was right, so it may be known.
 */
export async function countSecondFactorFailure(userId: string) {
  const counted = await secondFactorAccount().consume(userId);
  if (counted.consumed !== LIMITS.ownerLogin.twoFactorPerAccount.points) return;
  await secondFactorAccount().block(userId, LIMITS.ownerLogin.lockSeconds);
  const account = await findAccountById(userId);
  if (account && isStaffRole(account.role)) {
    sendEmailLater("account_locked", account.email, { minutes: Math.round(LIMITS.ownerLogin.lockSeconds / 60), factor: "code" });
  }
}

export async function recordStepUp(sessionId: string, userId: string) {
  await withSystem((tx) =>
    tx
      .insert(ownerStepUps)
      .values({ sessionId, userId, verifiedAt: sql`now()` })
      .onConflictDoUpdate({ target: ownerStepUps.sessionId, set: { verifiedAt: sql`now()` } }),
  );
}

/** True when this session passed step-up within LIMITS.ownerLogin.stepUpSeconds. */
export async function hasFreshStepUp(sessionId: string): Promise<boolean> {
  const window = `${LIMITS.ownerLogin.stepUpSeconds} seconds`;
  const rows = await withSystem((tx) =>
    tx
      .select({ sessionId: ownerStepUps.sessionId })
      .from(ownerStepUps)
      .where(and(eq(ownerStepUps.sessionId, sessionId), gt(ownerStepUps.verifiedAt, sql`now() - ${window}::interval`)))
      .limit(1),
  );
  return rows.length === 1;
}

/** When this session's step-up stops counting, or null when there is no fresh one. */
export async function stepUpUntil(sessionId: string): Promise<Date | null> {
  const rows = await withSystem((tx) =>
    tx.select({ verifiedAt: ownerStepUps.verifiedAt }).from(ownerStepUps).where(eq(ownerStepUps.sessionId, sessionId)).limit(1),
  );
  const at = rows[0]?.verifiedAt;
  if (!at) return null;
  const until = new Date(at.getTime() + LIMITS.ownerLogin.stepUpSeconds * 1000);
  return until.getTime() > Date.now() ? until : null;
}

/** For sensitive owner endpoints: 403 {code:"step_up_required"} unless step-up is fresh. */
export async function requireStepUp(session: { session: { id: string } }) {
  if (!(await hasFreshStepUp(session.session.id))) throw fail.forbidden({ ...STEP_UP_REQUIRED });
}
