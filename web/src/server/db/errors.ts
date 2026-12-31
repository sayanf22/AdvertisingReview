/** The PostgreSQL error (SQLSTATE and constraint) behind a driver or Drizzle error, if there is one. */
export function pgErrorOf(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current && typeof current === "object"; depth++) {
    const e = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) {
      return { code: e.code, constraint: typeof e.constraint === "string" ? e.constraint : undefined };
    }
    current = e.cause;
  }
  return {};
}

export const isUniqueViolation = (error: unknown, constraint?: string) => {
  const e = pgErrorOf(error);
  return e.code === "23505" && (!constraint || e.constraint === constraint);
};

export type ConsoleCapError = "admin_limit" | "superadmin_limit" | "last_superadmin";

const CONSOLE_CAPS: Record<string, ConsoleCapError> = {
  console_admin_cap: "admin_limit",
  console_superadmin_cap: "superadmin_limit",
  console_last_superadmin: "last_superadmin",
};

/** Which console seat rule (trigger console_seat_guard, drizzle/0013) refused the write, if any. */
export function consoleCapError(error: unknown): ConsoleCapError | null {
  const e = pgErrorOf(error);
  if (e.code !== "23514" || !e.constraint) return null;
  return Object.hasOwn(CONSOLE_CAPS, e.constraint) ? CONSOLE_CAPS[e.constraint] : null;
}
