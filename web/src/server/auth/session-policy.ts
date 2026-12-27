import { and, eq, lt, sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { sessions, users } from "../db/schema";
import { LIMITS } from "../limits";

/**
 * Which sessions are still good (D7, D10). Used by our session wrapper (src/server/auth/session.ts)
 * and by the Better Auth before-hook for its own session endpoints, so both apply the same rules:
 *
 * - user: status approved, email verified (the approval code proved the inbox), card activated;
 *   idle at most 30 days; absolute 30 days (expires_at).
 * - owner / staff: status approved, two-factor on; idle at most 7 days; absolute 7 days (expires_at is
 *   set to 7 days by the session create hook).
 * - a suspended, rejected or pending account has no valid session at all.
 */

export type SessionFacts = {
  sessionId: string;
  userId: string;
  expiresAt: Date;
  lastSeenAt: Date;
  role: "owner" | "staff" | "user";
  status: "pending" | "approved" | "suspended" | "rejected";
  emailVerified: boolean;
  activatedAt: Date | null;
  twoFactorEnabled: boolean;
};

export type Verdict = "ok" | "expired" | "idle" | "blocked";

export const isStaffRole = (role: SessionFacts["role"]) => role === "owner" || role === "staff";

export function idleLimitSeconds(role: SessionFacts["role"]) {
  return isStaffRole(role) ? LIMITS.sessions.ownerIdleSeconds : LIMITS.sessions.userIdleSeconds;
}

/** May this account hold a session at all (independent of time)? */
export function accountMayHoldSession(f: Pick<SessionFacts, "role" | "status" | "emailVerified" | "activatedAt" | "twoFactorEnabled">) {
  if (f.status !== "approved") return false;
  if (isStaffRole(f.role)) return f.twoFactorEnabled;
  return f.emailVerified && f.activatedAt !== null;
}

export function sessionVerdict(f: SessionFacts, now = Date.now()): Verdict {
  if (f.expiresAt.getTime() <= now) return "expired";
  if (!accountMayHoldSession(f)) return "blocked";
  if (now - f.lastSeenAt.getTime() > idleLimitSeconds(f.role) * 1000) return "idle";
  return "ok";
}

export async function loadSessionFacts(sessionId: string): Promise<SessionFacts | null> {
  const rows = await withSystem((tx) =>
    tx
      .select({
        sessionId: sessions.id,
        userId: sessions.userId,
        expiresAt: sessions.expiresAt,
        lastSeenAt: sessions.lastSeenAt,
        role: users.role,
        status: users.status,
        emailVerified: users.emailVerified,
        activatedAt: users.activatedAt,
        twoFactorEnabled: users.twoFactorEnabled,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.id, sessionId))
      .limit(1),
  );
  return rows[0] ?? null;
}

/** Records activity, at most once per LIMITS.sessions.touchEverySeconds (one cheap UPDATE). */
export async function touchSession(f: SessionFacts, now = Date.now()) {
  if (now - f.lastSeenAt.getTime() < LIMITS.sessions.touchEverySeconds * 1000) return;
  const every = `${LIMITS.sessions.touchEverySeconds} seconds`;
  await withSystem((tx) =>
    tx
      .update(sessions)
      .set({ lastSeenAt: sql`now()` })
      .where(and(eq(sessions.id, f.sessionId), lt(sessions.lastSeenAt, sql`now() - ${every}::interval`))),
  );
}

export async function deleteSessionById(sessionId: string) {
  await withSystem((tx) => tx.delete(sessions).where(eq(sessions.id, sessionId)));
}

/** Signs a user out everywhere (suspend, password reset, owner "sign out everywhere"). */
export async function revokeAllSessions(userId: string) {
  await withSystem((tx) => tx.delete(sessions).where(eq(sessions.userId, userId)));
}
