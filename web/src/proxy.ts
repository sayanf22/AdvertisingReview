import { NextResponse, type NextRequest } from "next/server";
import { OWNER_BASE, OWNER_COOKIE, PUBLIC_HOME, USER_COOKIE } from "@/lib/brand";

/**
 * Route gate (runs before rendering).
 * - Signed-in users opening "/" (or clicking the logo) land on their dashboard.
 *   The public site stays reachable on purpose at PUBLIC_HOME ("/home").
 * - Dashboard needs a user session, otherwise it goes to /login.
 * - The owner console answers 404 to anyone without an owner session.
 *
 * DEMO: cookies are checked for presence only. In production the backend verifies
 * a signed, httpOnly session and the role on every request.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const user = req.cookies.get(USER_COOKIE)?.value;
  const owner = req.cookies.get(OWNER_COOKIE)?.value;

  if (pathname === "/" && user) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  if (pathname === PUBLIC_HOME) {
    return NextResponse.rewrite(new URL("/", req.url));
  }

  if (pathname === "/login" && user) {
    return NextResponse.redirect(new URL("/dashboard", req.url));
  }

  if (pathname.startsWith("/dashboard") && !user) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  if (pathname === OWNER_BASE || pathname.startsWith(`${OWNER_BASE}/`)) {
    const isLogin = pathname === `${OWNER_BASE}/login`;
    if (isLogin && owner) return NextResponse.redirect(new URL(OWNER_BASE, req.url));
    const res = !isLogin && !owner ? NextResponse.rewrite(new URL("/__not-found", req.url)) : NextResponse.next();
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Cache-Control", "no-store");
    return res;
  }

  const res = NextResponse.next();
  if (pathname.startsWith("/dashboard") || pathname.startsWith("/setup/") || authPages.has(pathname)) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    res.headers.set("Cache-Control", "no-store");
  }
  // Reset links carry a secret token in the URL: never send it on to another site.
  if (pathname === "/reset-password") res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

const authPages = new Set(["/login", "/forgot-password", "/reset-password"]);

export const config = {
  matcher: ["/", "/home", "/login", "/forgot-password", "/reset-password", "/setup/:path*", "/dashboard", "/dashboard/:path*", "/ar-hq", "/ar-hq/:path*"],
};
