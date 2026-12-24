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

/** IPv6 clients are keyed on this prefix length: the /64 one home or phone connection normally gets. */
export const IPV6_PREFIX = 64;

/**
 * The key for a normalized address: IPv4 as is, IPv6 as its /64 network ("2001:db8:1:2::/64").
 * One subscriber controls a whole /64, so keying on the full IPv6 address would let them rotate past
 * every per-IP limit. Better Auth's own limiter collapses IPv6 to /64 too (its ipv6Subnet default).
 */
export function networkKey(address: string): string {
  if (address === DIRECT) return DIRECT;
  const parsed = ipaddr.parse(address);
  if (parsed.kind() !== "ipv6") return address;
  const bytes = parsed.toByteArray();
  bytes.fill(0, IPV6_PREFIX / 8);
  return `${ipaddr.fromByteArray(bytes).toString()}/${IPV6_PREFIX}`;
}

/**
 * The client (D12): the key every per-IP limit, IP hash and visitor hash uses. Behind Nginx
 * (TRUST_PROXY=1) it comes from X-Real-IP, which Nginx overwrites with the peer address; Next.js
 * listens on 127.0.0.1 only, so nobody else can set it. IPv4 clients are their address, IPv6 clients
 * their /64 (networkKey). Without the proxy flag no header is trusted and every client shares the
 * literal "direct".
 */
export function clientIp(source: Request | Headers): string {
  if (!config().TRUST_PROXY) return DIRECT;
  const headers = source instanceof Headers ? source : source.headers;
  const real = headers.get(REAL_IP_HEADER);
  const address = real && normalizeIp(real);
  return address ? networkKey(address) : DIRECT;
}
