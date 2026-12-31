/**
 * Session cookie settings for Better Auth (plan section 6, console accounts D11). Pure, so a unit
 * test can check them for an https and an http APP_URL: prefix `dtt`, HttpOnly, SameSite=Strict,
 * path `/`, and Secure (with the `__Secure-` name prefix) when APP_URL is https.
 */
export function cookieOptions(appUrl: string) {
  const secure = new URL(appUrl).protocol === "https:";
  return {
    cookiePrefix: "dtt",
    useSecureCookies: secure,
    defaultCookieAttributes: { httpOnly: true, sameSite: "strict" as const, secure, path: "/" },
  };
}
