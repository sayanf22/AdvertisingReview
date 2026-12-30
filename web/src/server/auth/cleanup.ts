import { sql } from "drizzle-orm";
import { withSystem } from "../db/context";

/**
 * Daily clean-up of auth rows nobody can use any more (worker job `auth.cleanup`):
 *
 * - sessions past their absolute end (Better Auth refuses them; sign-ins stay in the audit log as
 *   `user.sign_in`, and the shop details page lists only sessions that have not ended);
 * - Better Auth verifications (reset links, passkey challenges) a day after they expired;
 * - Better Auth rate-limit rows untouched for a day (every window is a minute, limits.ts `betterAuth`);
 * - pending-verification sessions (15 minutes) past their end.
 */
export async function cleanupAuth(): Promise<{ sessions: number; verifications: number; rateLimits: number; pendingVerifications: number }> {
  return withSystem(async (tx) => {
    const sessions = await tx.execute(sql`delete from sessions where expires_at < now()`);
    const verifications = await tx.execute(sql`delete from verifications where expires_at < now() - interval '1 day'`);
    const rateLimits = await tx.execute(
      sql`delete from rate_limits where last_request < (extract(epoch from now()) * 1000 - 86400000)`,
    );
    const pending = await tx.execute(sql`delete from pending_verifications where expires_at < now()`);
    return {
      sessions: sessions.rowCount ?? 0,
      verifications: verifications.rowCount ?? 0,
      rateLimits: rateLimits.rowCount ?? 0,
      pendingVerifications: pending.rowCount ?? 0,
    };
  });
}
