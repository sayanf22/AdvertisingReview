/**
 * Google review links a shop may put behind its star rating block (4-5 stars open this link). The
 * value is trimmed and must parse with `new URL()`, use `https:`, have no username, password or port,
 * be at most 300 characters and hold no whitespace or control characters. Host (lower-cased, exact
 * match, no subdomains) and path rules:
 *
 * - `g.page`: any path longer than `/` (Google's "Ask for reviews" link is `https://g.page/r/<id>/review`).
 * - `search.google.com`: path starts with `/local/writereview` or `/local/reviews`.
 * - `www.google.com`: path is `/maps` or starts with `/maps/`.
 * - `maps.google.com`: path is `/` or starts with `/maps` (other paths such as `/url?q=`, a redirector,
 *   are refused).
 * - `maps.app.goo.gl`: path is `/` followed by 1-64 characters of `[A-Za-z0-9_-]`.
 *
 * Everything else is refused: `http:`, `google.com` without `www`, `goo.gl`, `g.co`, look-alikes such as
 * `g.page.evil.example` or `www.google.com.evil.example`, `https://evil.example@g.page/...`,
 * `www.google.com/url?...`. An empty string means "no link" and is handled by the caller.
 */

export const GOOGLE_REVIEW_MAX = 300;

export const GOOGLE_REVIEW_HOSTS: Readonly<Record<string, (path: string) => boolean>> = {
  "g.page": (path) => path.length > 1,
  "search.google.com": (path) => path.startsWith("/local/writereview") || path.startsWith("/local/reviews"),
  "www.google.com": (path) => path === "/maps" || path.startsWith("/maps/"),
  "maps.google.com": (path) => path === "/" || path.startsWith("/maps"),
  "maps.app.goo.gl": (path) => /^\/[A-Za-z0-9_-]{1,64}$/.test(path),
};

/** True when `value` is a Google review link from the allowlist above. */
export function googleReviewUrlAllowed(value: string): boolean {
  const v = value.trim();
  if (!v || v.length > GOOGLE_REVIEW_MAX) return false;
  if (/[\s\u0000-\u001f\u007f]/.test(v)) return false;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  // `new URL` drops a default port (":443") and an empty "user:@"; refuse both as written as well.
  const authority = /^https:\/\/([^/?#\\]*)/i.exec(v)?.[1] ?? "";
  if (authority.includes("@") || authority.includes(":")) return false;
  const rule = Object.hasOwn(GOOGLE_REVIEW_HOSTS, url.hostname) ? GOOGLE_REVIEW_HOSTS[url.hostname] : undefined;
  return rule ? rule(url.pathname) : false;
}
