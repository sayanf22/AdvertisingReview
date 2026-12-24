import { NextResponse, type NextRequest } from "next/server";
import { OWNER_BASE, PUBLIC_HOME, SESSION_COOKIES } from "@/lib/brand";

/**
 * Runs before every page (not API routes, scans, media or static files; see `config.matcher`).
 *
 * 1. A fresh CSP nonce per request (D11). Next.js reads it from the request's Content-Security-Policy
 *    header and adds it to its own scripts; the root layout passes `x-nonce` to client code that loads
 *    the Turnstile script. Every page is rendered per request because the root layout reads headers().
 * 2. Fast redirects on the presence of the session cookie only. This is NOT the security check: the
 *    dashboard layout, the console layout and every route handler verify the session on the server.
 * 3. noindex/no-store on private pages; no referrer from the reset page (its URL holds a token).
 */

const AUTH_PAGES = new Set(["/login", "/forgot-password", "/reset-password"]);

function contentSecurityPolicy(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  const https = (process.env.APP_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? "").startsWith("https://");
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://challenges.cloudflare.com${dev ? " 'unsafe-eval'" : ""}`,
    // Templates render style="--t-…" attributes (src/lib/style.ts), so inline styles stay allowed.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "frame-ancestors 'none'",
    "form-action 'self'",
    // No page uses <base>; 'none' is the OWASP ASVS 5.0 (3.4.3) minimum.
    "base-uri 'none'",
    "object-src 'none'",
    ...(https && !dev ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const signedIn = SESSION_COOKIES.some((name) => req.cookies.has(name));

  if (pathname === "/" && signedIn) return NextResponse.redirect(new URL("/dashboard", req.url));
  if ((pathname === "/dashboard" || pathname.startsWith("/dashboard/")) && !signedIn) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = contentSecurityPolicy(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const forward = { request: { headers: requestHeaders } };

  const ownerConsole = pathname === OWNER_BASE || pathname.startsWith(`${OWNER_BASE}/`);
  const ownerLogin = pathname === `${OWNER_BASE}/login`;

  let res: NextResponse;
  if (pathname === PUBLIC_HOME) res = NextResponse.rewrite(new URL("/", req.url), forward);
  // No session cookie at all: the console answers 404 without rendering anything.
  else if (ownerConsole && !ownerLogin && !signedIn) res = NextResponse.rewrite(new URL("/__not-found", req.url), forward);
  else res = NextResponse.next(forward);

  res.headers.set("Content-Security-Policy", csp);
  if (ownerConsole || pathname === "/dashboard" || pathname.startsWith("/dashboard/") || pathname.startsWith("/setup/") || AUTH_PAGES.has(pathname)) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Cache-Control", "no-store");
  }
  // Reset links carry a secret token in the URL: never send it on to another site.
  if (pathname === "/reset-password") res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

export const config = {
  // Everything except API routes, scan and link redirects, uploaded media and static files.
  matcher: ["/((?!api/|_next/static|_next/image|favicon\\.ico|media/|q/|t/|go/).*)"],
};
