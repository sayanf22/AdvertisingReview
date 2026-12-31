import { and, eq, gt, sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { ownerStepUps } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { fail } from "../http/response";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import { findAccountById, findCredentialById } from "./accounts";
import { hashPassword, verifyPassword } from "./argon2";
import { isConsoleRole } from "./console-roles";

/**
 * Step-up for sensitive console actions (D21, console accounts D3).
 *
 * - The console account confirms with its password: exactly one Argon2id operation per attempt on
 *   every path (no hash stored: one hash of the input instead), so timing reveals nothing.
 * - A right password unlocks sensitive actions for LIMITS.ownerLogin.stepUpSeconds on this session.
 *   Required for generate batch, approve, resend code, export, replace card, add passkey and role changes.
 * - Wrong passwords are counted per account from any network; the 10th in an hour locks step-up for
 *   LIMITS.ownerLogin.lockSeconds and emails the account.
 */

export const STEP_UP_REQUIRED = { code: "step_up_required", error: "Enter your password to continue." } as const;

/** True when this is the account's current password. */
export async function verifyStepUpPassword(userId: string, password: string): Promise<boolean> {
  const account = await findCredentialById(userId);
  if (!account?.passwordHash) {
    await hashPassword(password || "-");
    return false;
  }
  return verifyPassword(account.passwordHash, password);
}

/** The answer while an account's step-up is locked. */
export const STEP_UP_LOCKED = "Too many wrong passwords. Confirming actions is locked for a while.";

/** Wrong step-up passwords per account, from any network (the per-IP limit alone is weak against address rotation). */
const stepUpAccount = () => limiter("owner_stepup_account", LIMITS.ownerLogin.stepUpPerAccount);

/** Is this account's step-up locked? (Does not count.) */
export function stepUpLock(userId: string) {
  return stepUpAccount().isOver(userId);
}

/**
 * Counts one wrong password for this account. The last one the rule allows locks step-up for
 * LIMITS.ownerLogin.lockSeconds and emails the account: someone may be using its session.
 */
export async function countStepUpFailure(userId: string) {
  const counted = await stepUpAccount().consume(userId);
  if (counted.consumed !== LIMITS.ownerLogin.stepUpPerAccount.points) return;
  await stepUpAccount().block(userId, LIMITS.ownerLogin.lockSeconds);
  const account = await findAccountById(userId);
  if (account && isConsoleRole(account.role)) {
    sendEmailLater("account_locked", account.email, { minutes: Math.round(LIMITS.ownerLogin.lockSeconds / 60), factor: "confirm" });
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

/** For sensitive console endpoints: 403 {code:"step_up_required"} unless step-up is fresh. */
export async function requireStepUp(session: { session: { id: string } }) {
  if (!(await hasFreshStepUp(session.session.id))) throw fail.forbidden({ ...STEP_UP_REQUIRED });
}
