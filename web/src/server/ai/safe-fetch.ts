import { lookup as dnsLookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import net from "node:net";
import type { Readable } from "node:stream";
import zlib from "node:zlib";
import ipaddr from "ipaddr.js";

/**
 * SSRF-safe fetch of a shop's website for the AI pre-fill (sec doc 6, plan.md D27). The URL comes from
 * the user, so every hop is checked before anything connects:
 *
 * - https only, port 443 only, no user name or password in the URL;
 * - the host name is resolved here and every address must be public unicast (ipaddr.js): loopback,
 *   private, link-local (cloud metadata 169.254.169.254), CGNAT, multicast, reserved, IPv6 unique-local,
 *   and IPv4-mapped / NAT64 / 6to4 / Teredo forms of those are all refused;
 * - the connection is pinned to the checked address (custom `lookup`), so a second DNS answer can't
 *   switch it to an internal address (DNS rebinding); TLS still verifies the real host name;
 * - at most 3 redirects, each checked the same way; 5 seconds in total; 1 MB of (decompressed) body;
 *   only text/html.
 */

export const FETCH_LIMITS = { timeoutMs: 5_000, maxBytes: 1024 * 1024, maxRedirects: 3 } as const;

export type RefusedReason = "url" | "address" | "dns" | "redirects" | "status" | "type" | "timeout" | "network";

export class FetchRefused extends Error {
  constructor(readonly reason: RefusedReason) {
    super(`fetch refused: ${reason}`);
    this.name = "FetchRefused";
  }
}

export type Address = { address: string; family: 4 | 6 };
export type Resolver = (hostname: string) => Promise<Address[]>;
export type Hop = { status: number; location: string | null; contentType: string; read: () => Promise<string>; discard: () => void };
export type Transport = (url: URL, address: Address, signal: AbortSignal) => Promise<Hop>;

const USER_AGENT = "DesigntotapBot/1.0 (+https://designtotap.in)";

/** True only for public unicast addresses (IPv4-mapped IPv6 is judged as the IPv4 inside). */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let ip = ipaddr.parse(address);
  if (ip.kind() === "ipv6" && (ip as ipaddr.IPv6).isIPv4MappedAddress()) ip = (ip as ipaddr.IPv6).toIPv4Address();
  return ip.range() === "unicast";
}

/** The URL if it may be fetched at all (scheme, port, credentials), else null. */
export function checkUrl(input: string | URL): URL | null {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443") || url.username || url.password) return null;
  if (!url.hostname) return null;
  return url;
}

const defaultResolve: Resolver = async (hostname) => {
  const found = await dnsLookup(hostname, { all: true, verbatim: true });
  return found.map((a) => ({ address: a.address, family: a.family === 6 ? 6 : 4 }));
};

/** Reads at most `max` bytes (after decompression), then stops; the rest is dropped. */
export async function readCapped(stream: Readable, encoding: string | undefined, max: number): Promise<string> {
  const enc = (encoding ?? "identity").trim().toLowerCase();
  let source: Readable = stream;
  if (enc === "gzip" || enc === "x-gzip") source = stream.pipe(zlib.createGunzip());
  else if (enc === "deflate") source = stream.pipe(zlib.createInflate());
  else if (enc === "br") source = stream.pipe(zlib.createBrotliDecompress());
  else if (enc !== "identity" && enc !== "") throw new FetchRefused("type");

  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of source) {
      const buf = chunk as Buffer;
      const room = max - total;
      chunks.push(buf.length > room ? buf.subarray(0, room) : buf);
      total += Math.min(buf.length, room);
      if (total >= max) break;
    }
  } catch {
    if (total === 0) throw new FetchRefused("network");
  } finally {
    stream.destroy();
    if (source !== stream) source.destroy();
  }
  return Buffer.concat(chunks).toString("utf8");
}

const defaultTransport: Transport = (url, pinned, signal) =>
  new Promise<Hop>((resolve, reject) => {
    const req = https.request(
      {
        protocol: "https:",
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        agent: false,
        signal,
        // Connect to the address we checked, never to a fresh DNS answer.
        lookup: ((_host: string, opts: { all?: boolean }, cb: (...args: unknown[]) => void) => {
          if (opts?.all) cb(null, [{ address: pinned.address, family: pinned.family }]);
          else cb(null, pinned.address, pinned.family);
        }) as never,
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml",
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en-IN,en;q=0.8",
        },
      },
      (res: IncomingMessage) => {
        resolve({
          status: res.statusCode ?? 0,
          location: typeof res.headers.location === "string" ? res.headers.location : null,
          contentType: String(res.headers["content-type"] ?? ""),
          read: () => readCapped(res, res.headers["content-encoding"], FETCH_LIMITS.maxBytes),
          discard: () => res.destroy(),
        });
      },
    );
    req.on("error", reject);
    req.end();
  });

/**
 * Fetches an HTML page under the rules above. Throws FetchRefused; never connects to a non-public
 * address. `deps` replace DNS and the network in tests.
 */
export async function safeFetchHtml(input: string, deps: { resolve?: Resolver; transport?: Transport; timeoutMs?: number } = {}): Promise<{ url: string; html: string }> {
  const resolve = deps.resolve ?? defaultResolve;
  const transport = deps.transport ?? defaultTransport;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FETCH_LIMITS.timeoutMs);
  try {
    let current = input;
    for (let hop = 0; ; hop++) {
      const url = checkUrl(current);
      if (!url) throw new FetchRefused("url");
      const host = url.hostname.replace(/^\[|\]$/g, "");
      let addresses: Address[];
      if (net.isIP(host)) addresses = [{ address: host, family: net.isIP(host) === 6 ? 6 : 4 }];
      else {
        try {
          addresses = await resolve(host);
        } catch {
          throw new FetchRefused("dns");
        }
      }
      if (addresses.length === 0) throw new FetchRefused("dns");
      // Every answer must be public: a mixed answer could be a rebinding attempt.
      if (!addresses.every((a) => isPublicAddress(a.address))) throw new FetchRefused("address");
      if (controller.signal.aborted) throw new FetchRefused("timeout");

      let res: Hop;
      try {
        res = await transport(url, addresses[0]!, controller.signal);
      } catch (error) {
        if (error instanceof FetchRefused) throw error;
        throw new FetchRefused(controller.signal.aborted ? "timeout" : "network");
      }

      if (res.status >= 300 && res.status < 400 && res.location) {
        res.discard();
        if (hop >= FETCH_LIMITS.maxRedirects) throw new FetchRefused("redirects");
        try {
          current = new URL(res.location, url).toString();
        } catch {
          throw new FetchRefused("url");
        }
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        res.discard();
        throw new FetchRefused("status");
      }
      if (!/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(res.contentType)) {
        res.discard();
        throw new FetchRefused("type");
      }
      try {
        return { url: url.toString(), html: await res.read() };
      } catch (error) {
        if (error instanceof FetchRefused) throw error;
        throw new FetchRefused(controller.signal.aborted ? "timeout" : "network");
      }
    }
  } finally {
    clearTimeout(timer);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) => s.replace(/&(#?\w+);/g, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m);
const clean = (s: string, max: number) => decode(s).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

function meta(html: string, key: string): string {
  const tag = new RegExp(`<meta\\b[^>]*(?:name|property)\\s*=\\s*["']${key}["'][^>]*>`, "i").exec(html)?.[0];
  return tag ? (/content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] ?? "") : "";
}

/** Title, description and a short text excerpt of a page, as plain text for the AI prompt. */
export function extractPage(html: string): { title: string; description: string; text: string } {
  const head = html.slice(0, 200_000);
  const title = clean(meta(head, "og:title") || /<title[^>]*>([^<]*)<\/title>/i.exec(head)?.[1] || "", 120);
  const description = clean(meta(head, "description") || meta(head, "og:description"), 300);
  const body = html
    .replace(/<(script|style|noscript|template|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]{0,2000}>/g, " ");
  return { title, description, text: clean(body, 2_000) };
}
