import { headers } from "next/headers";
import { consoleRoleOf, isConsoleRole, type ConsoleRole } from "../auth/console-roles";
import { getSession, type AppSession } from "../auth/session";
import { accountOf, type MeAccount } from "../profiles/account";

/**
 * Session checks for server components and layouts (next/headers). Same rules as the route handlers:
 * every call re-reads the session and the account from PostgreSQL, so a revoked session, a suspended
 * account or an idle timeout takes effect on the next page load.
 */

export async function currentSession(): Promise<AppSession | null> {
  return getSession(new Headers(await headers()));
}

/** An activated user (role `user`) and their account, or null. */
export async function currentUser(): Promise<{ session: AppSession; account: MeAccount } | null> {
  const session = await currentSession();
  if (!session || session.user.role !== "user") return null;
  const account = await accountOf(session.user.id);
  return account ? { session, account } : null;
}

/** A console session (approved superadmin or admin) and its role, or null (the console then answers 404). */
export async function currentConsole(): Promise<(AppSession & { consoleRole: ConsoleRole }) | null> {
  const session = await currentSession();
  if (!session || !isConsoleRole(session.user.role) || session.user.status !== "approved") return null;
  return { ...session, consoleRole: consoleRoleOf(session.user.role)! };
}
