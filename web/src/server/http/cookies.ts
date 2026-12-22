import { config } from "../config";

/**
 * Cookies set by app route handlers (claim ticket, scan source). Better Auth sets its own.
 * Values are base64url tokens or fixed words, so they never need encoding.
 */

const NAME = /^[A-Za-z0-9_-]+$/;
const VALUE = /^[A-Za-z0-9_-]*$/;

/** True when the app runs on https (production): cookies get `Secure` and the `__Host-` prefix. */
export function secureApp(): boolean {
  return new URL(config().APP_URL).protocol === "https:";
}

export type CookieOptions = { maxAge: number; path: string; sameSite: "Strict" | "Lax"; httpOnly?: boolean };

export function serializeCookie(name: string, value: string, opts: CookieOptions): string {
  if (!NAME.test(name) || !VALUE.test(value)) throw new Error("cookie: bad name or value");
  const parts = [`${name}=${value}`, `Path=${opts.path}`, `Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`, `SameSite=${opts.sameSite}`];
  if (opts.httpOnly !== false) parts.push("HttpOnly");
  if (secureApp()) parts.push("Secure");
  return parts.join("; ");
}

/** One cookie from the request's Cookie header, or null. */
export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
