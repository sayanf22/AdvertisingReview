import { hmac, safeEqual } from "../crypto";
import { serializeCookie } from "../http/cookies";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";

/**
 * Unknown QR ids per IP (plan section 9, D19): after 20 in 10 minutes the scan screen asks for a
 * Turnstile check (POST /api/scan/verify clears this soft counter); 60 in 10 minutes → 429.
 * Ids are 60-bit random values, so a person almost never meets an unknown one; a script guessing ids
 * hits these limits at once.
 *
 * Each unknown id counts once per visit: /q and /t count it and redirect to /setup/{id} with a short
 * marker cookie (HMAC of the id, the client and an expiry), and /setup skips the count when the
 * marker is valid. /setup opened directly, or with a forged or expired marker, counts as before.
 */

const soft = () => limiter("scan_unknown_soft", LIMITS.scan.unknownIdsSoft);
const hard = () => limiter("scan_unknown_hard", LIMITS.scan.unknownIdsHard);

export type UnknownIdGate = { checkRequired: boolean; blocked: boolean; retryAfter: number };

/** Counts one unknown id for this IP. */
export async function noteUnknownId(ip: string): Promise<UnknownIdGate> {
  const [s, h] = await Promise.all([soft().consume(ip), hard().consume(ip)]);
  return { checkRequired: !s.allowed, blocked: !h.allowed, retryAfter: h.allowed ? 0 : h.retryAfter };
}

/** Does this IP have to pass the Turnstile check before seeing more card screens? (Does not count.) */
export async function scanCheckRequired(ip: string): Promise<boolean> {
  return (await soft().isOver(ip)).over;
}

/** A passed Turnstile check clears the soft counter (the hard cap stays). */
export async function clearScanCheck(ip: string): Promise<void> {
  await soft().delete(ip);
}

/** Set by /q and /t on the redirect to /setup/{id} for an unknown id they counted. */
export const COUNTED_COOKIE = "dtt_uk";
/** The browser follows the redirect at once; the marker only has to outlive that. */
const COUNTED_SECONDS = 30;
const MARKER = /^(\d{1,12})-([A-Za-z0-9_-]{43})$/;

const markerMac = (publicId: string, expires: number, ip: string) => hmac("scan", publicId, String(expires), ip).toString("base64url");

/** Set-Cookie for /setup/{publicId}: "this unknown id was already counted for this client". */
export function countedMarker(publicId: string, ip: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + COUNTED_SECONDS;
  return serializeCookie(COUNTED_COOKIE, `${expires}-${markerMac(publicId, expires, ip)}`, {
    maxAge: COUNTED_SECONDS,
    path: `/setup/${publicId}`,
    sameSite: "Lax",
  });
}

/** True when `value` is a live marker /q or /t set for this id and this client. */
export function wasCounted(value: string | null | undefined, publicId: string, ip: string, now = Date.now()): boolean {
  const match = MARKER.exec(value ?? "");
  if (!match) return false;
  const expires = Number(match[1]);
  if (expires * 1000 < now) return false;
  return safeEqual(Buffer.from(match[2]!), Buffer.from(markerMac(publicId, expires, ip)));
}
