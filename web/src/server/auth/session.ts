import { fail } from "../http/response";
import { getAuth } from "./auth";
import { consoleRoleOf, isConsoleRole } from "./console-roles";
import { deleteSessionById, loadSessionFacts, revokeAllSessions, sessionVerdict, touchSession, type SessionFacts } from "./session-policy";

/**
 * Server-side session checks for route handlers, server actions and server components (D7, D10).
 * `src/proxy.ts` only redirects; these functions are the security check. Every call re-reads the
 * session and the account from PostgreSQL (no cookie cache), so a revoked session, a suspended
 * account or an idle timeout takes effect on the next request.
 */

export type AppSession = {
  session: { id: string; userId: string; expiresAt: Date };
  user: {
    id: string;
    email: string;
    name: string;
    role: SessionFacts["role"];
    status: SessionFacts["status"];
    activatedAt: Date | null;
  };
};

/** The valid session for these request headers, or null. Deletes sessions that are idle or blocked. */
export async function getSession(headers: Headers): Promise<AppSession | null> {
  const found = await getAuth().api.getSession({ headers, query: { disableCookieCache: true, disableRefresh: true } });
  if (!found) return null;
  const facts = await loadSessionFacts(found.session.id);
  if (!facts) return null;
  const verdict = sessionVerdict(facts);
  if (verdict !== "ok") {
    await deleteSessionById(facts.sessionId);
    return null;
  }
  await touchSession(facts);
  return {
    session: { id: facts.sessionId, userId: facts.userId, expiresAt: facts.expiresAt },
    user: {
      id: facts.userId,
      email: found.user.email,
      name: found.user.name,
      role: facts.role,
      status: facts.status,
      activatedAt: facts.activatedAt,
    },
  };
}

/** A signed-in, activated user (role `user`). 401 otherwise. */
export async function requireUser(headers: Headers): Promise<AppSession> {
  const s = await getSession(headers);
  if (!s || s.user.role !== "user") throw fail.unauthorized();
  return s;
}

/**
 * A console session: an approved superadmin (role `owner`) or admin (role `staff`). The owner console
 * answers 404 to everyone else, so it can't even be confirmed to exist.
 */
export async function requireConsole(headers: Headers): Promise<AppSession> {
  const s = await getSession(headers);
  if (!s || !isConsoleRole(s.user.role) || s.user.status !== "approved") throw fail.notFound();
  return s;
}

export const SUPERADMIN_REQUIRED = { code: "superadmin_required", error: "Only a superadmin can do this." } as const;

/** After requireConsole: a superadmin only. An admin gets 403 {code: "superadmin_required"}. */
export function requireSuperadmin(session: AppSession): void {
  if (consoleRoleOf(session.user.role) !== "superadmin") throw fail.forbidden({ ...SUPERADMIN_REQUIRED });
}

export { revokeAllSessions };
