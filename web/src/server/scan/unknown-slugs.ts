import { hmac, safeEqual } from "../crypto";
import { serializeCookie } from "../http/cookies";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";

/**
 * Unknown page addresses per network (LIMITS.pages, plan section 9). Page slugs come from business
 * names, so a script can try names or number plates one after another, and Gaadi Hatao pages show the
 * car owner's name and number. /p/{slug}, /go/{slug}/{linkId}, POST /api/alerts/{slug} and POST /api/reviews/{slug} count every
 * slug without a live page. Past the limit the network has to show it reached the page another way
 * until the 10-minute window ends, so further guesses no longer tell which addresses exist:
 *
 *   - A card scan always gets through. /q and /t (and /setup/{id}/open) set a page marker on their
 *     redirect to /p/{slug}: an HMAC of the slug, the network and an expiry, in path-scoped cookies for
 *     /p/{slug}, /go/{slug}, /api/alerts/{slug} and /api/reviews/{slug}. Getting one takes a valid 60-bit card id, so it
 *     reveals no slug the visitor didn't already have.
 *   - A shared link gets a robot check on /p (POST /api/pages/verify), which sets the same marker for
 *     that one slug. /go, alerts and ratings without a marker answer 404 (they are only reached from a page).
 *
 * A valid marker only skips the block; an unknown slug still counts. Like every limit, a database
 * error is thrown and the request fails closed.
 */
const unknown = () => limiter("page_unknown_slug", LIMITS.pages.unknownSlugsPerIp);

/** Cookie name of the page marker (one cookie per path, so several scanned cards don't overwrite each other). */
export const PAGE_COOKIE = "dtt_pg";
/** One visit: reading a menu, sending an alert, tapping a button. A new scan sets a new marker. */
const PAGE_MARKER_SECONDS = 60 * 60;
const SLUG = /^[a-z0-9-]{1,60}$/;
const MARKER = /^(\d{1,12})-([A-Za-z0-9_-]{43})$/;
const markerMac = (slug: string, expires: number, ip: string) => hmac("page", slug, String(expires), ip).toString("base64url");

/** Set-Cookie lines that let this network open /p/{slug}, its /go links, its alerts and its star rating past the limit. */
export function pageMarkers(slug: string, ip: string, now = Date.now()): string[] {
  if (!SLUG.test(slug)) throw new Error("page marker: bad slug");
  const expires = Math.floor(now / 1000) + PAGE_MARKER_SECONDS;
  const value = `${expires}-${markerMac(slug, expires, ip)}`;
  return [`/p/${slug}`, `/go/${slug}`, `/api/alerts/${slug}`, `/api/reviews/${slug}`].map((path) =>
    serializeCookie(PAGE_COOKIE, value, { maxAge: PAGE_MARKER_SECONDS, path, sameSite: "Lax" }),
  );
}

/** True when `value` is a live marker for this slug and this network. */
export function hasPageMarker(value: string | null | undefined, slug: string, ip: string, now = Date.now()): boolean {
  const match = MARKER.exec(value ?? "");
  if (!match || !SLUG.test(slug)) return false;
  const expires = Number(match[1]);
  if (expires * 1000 < now) return false;
  return safeEqual(Buffer.from(match[2]!), Buffer.from(markerMac(slug, expires, ip)));
}

/**
 * True while this network is over the limit and the request has no page marker for this slug: the
 * address then answers as unknown (/go, alerts) or with the robot check (/p).
 */
export async function pageLookupsBlocked(ip: string, slug: string, marker: string | null | undefined): Promise<boolean> {
  if (hasPageMarker(marker, slug, ip)) return false;
  return (await unknown().isOver(ip)).over;
}

/** Counts one address without a live page for this network. */
export async function noteUnknownSlug(ip: string): Promise<void> {
  await unknown().consume(ip);
}
