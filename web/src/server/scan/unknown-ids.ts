import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";

/**
 * Unknown QR ids per IP (plan section 9, D19): after 20 in 10 minutes the scan screen asks for a
 * Turnstile check (POST /api/scan/verify clears this soft counter); 60 in 10 minutes → 429.
 * Ids are 60-bit random values, so a person almost never meets an unknown one; a script guessing ids
 * hits these limits at once.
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
