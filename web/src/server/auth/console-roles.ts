/**
 * Console roles (D1). No enum change: `users.role = 'owner'` is the superadmin and `'staff'` is an
 * admin. Both sign in to the owner console; only a superadmin manages console accounts and reads the
 * audit log. `user` is a shop account and never gets a console session.
 */

export type DbRole = "owner" | "staff" | "user";
export type ConsoleRole = "superadmin" | "admin";

export const isConsoleRole = (role: DbRole) => role === "owner" || role === "staff";

export function consoleRoleOf(role: DbRole): ConsoleRole | null {
  if (role === "owner") return "superadmin";
  if (role === "staff") return "admin";
  return null;
}
