import ipaddr from "ipaddr.js";
import { config } from "../config";

/** Used for every client when TRUST_PROXY is off (no trustworthy address; one shared bucket). */
export const DIRECT = "direct";

/** Better Auth reads the client IP from this header only (never X-Forwarded-For). */
export const REAL_IP_HEADER = "x-real-ip";
/** A header nobody sets: with TRUST_PROXY off Better Auth must not trust any client header. */
export const NO_IP_HEADER = "x-dtt-no-client-ip";

/**
 * Canonical text form; IPv4-mapped IPv6 (::ffff:1.2.3.4) becomes plain IPv4. Only dotted-quad IPv4
 * and standard IPv6 are accepted (no "0x7f.1" or "127.1" shorthand).
 */
export function normalizeIp(value: string): string | null {
  const text = value.trim();
  if (!ipaddr.IPv4.isValidFourPartDecimal(text) && !ipaddr.IPv6.isValid(text)) return null;
  return ipaddr.process(text).toString();
}

/**
 * The client IP (D12). Behind Nginx (TRUST_PROXY=1) it is X-Real-IP, which Nginx overwrites with the
 * peer address; Next.js listens on 127.0.0.1 only, so nobody else can set it. Without the proxy flag
 * no header is trusted and every client shares the literal "direct".
 */
export function clientIp(source: Request | Headers): string {
  if (!config().TRUST_PROXY) return DIRECT;
  const headers = source instanceof Headers ? source : source.headers;
  const real = headers.get(REAL_IP_HEADER);
  return (real && normalizeIp(real)) || DIRECT;
}
