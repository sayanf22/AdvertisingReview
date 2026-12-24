import { sql } from "drizzle-orm";
import { parsePublicId } from "@/lib/codes";
import { config } from "../config";
import { withPublic, withSystem } from "../db/context";
import { serializeCookie } from "../http/cookies";
import { clientIp } from "../http/ip";
import { LIMITS } from "../limits";
import { log } from "../log";
import { isBot, isPrefetch } from "./bots";
import { cacheDestination, cachedDestination, type Destination } from "./cache";
import { countedMarker, noteUnknownId } from "./unknown-ids";
import { pageMarkers } from "./unknown-slugs";
import { dailySalt, deviceClass, visitorHash } from "./visitor";

/**
 * GET/HEAD /q/{id} (QR scan) and /t/{id} (NFC tap) (plan sections 3.2, 4 step 1, 5, 10; D19, D20).
 *
 *   active card + published page → 302 /p/{slug}, with the page marker (./unknown-slugs.ts)
 *   everything else (unknown id, in stock, sold, being set up, held, suspended, retired, active but
 *   not published) → 302 /setup/{id}, the same answer for all of them
 *   not an id at all → 404
 *
 * Redirect targets are built only from the database (the slug) or the canonical 12-character id, on
 * our own APP_URL origin: never from the Host header or any other request input. Every answer is
 * `Cache-Control: no-store`, so each scan reaches the server and is counted.
 *
 * Counting (active cards only): GET only (HEAD gets the same redirect uncounted), no prefetch or
 * prerender, no bots or link previews, one count per visitor per card per 30 seconds. NFC query
 * parameters (`picc_data`, `cmac`) are ignored until NTAG 424 DNA support is added.
 */

export type Medium = "qr" | "nfc";

/** Tells the live page's view beacon that this visit was already counted as a scan (D20). */
export const SOURCE_COOKIE = "dtt_src";
const SOURCE_SECONDS = 60;

const NO_STORE = "no-store";

function redirect(path: string, setCookies: string[] = []): Response {
  const headers = new Headers({
    Location: new URL(path, new URL(config().APP_URL).origin).toString(),
    "Cache-Control": NO_STORE,
    "X-Robots-Tag": "noindex, nofollow",
  });
  for (const cookie of setCookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

function plain(status: number, text: string, extra: Record<string, string> = {}): Response {
  return new Response(text, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": NO_STORE, "X-Robots-Tag": "noindex, nofollow", ...extra },
  });
}

type DestinationRow = { qr_id: string; user_id: string; profile_id: string; slug: string; published: boolean };

/** Where an active card of an approved account goes (null for every other card and unknown ids). */
async function destinationFor(publicId: string): Promise<Destination | null> {
  const hit = cachedDestination(publicId);
  if (hit) return hit;
  const res = await withPublic((tx) => tx.execute<DestinationRow>(sql`select * from public_card_destination(${publicId})`));
  const row = res.rows[0];
  if (!row) return null;
  const dest: Destination = { qrId: row.qr_id, userId: row.user_id, profileId: row.profile_id, slug: row.slug, published: row.published };
  cacheDestination(publicId, dest);
  return dest;
}

async function cardExists(publicId: string): Promise<boolean> {
  const res = await withPublic((tx) => tx.execute(sql`select 1 from public_card_state(${publicId})`));
  return res.rows.length > 0;
}

/** Records one scan or tap, unless the same visitor counted on this card in the last 30 seconds. */
async function countScan(req: Request, dest: Destination, medium: Medium) {
  const ua = req.headers.get("user-agent") ?? "";
  if (req.method !== "GET" || isPrefetch(req.headers) || isBot(ua)) return;
  const ip = clientIp(req);
  const hash = visitorHash(await dailySalt(), ip, ua);
  const debounce = `${LIMITS.scan.debounceSeconds} seconds`;
  await withSystem((tx) =>
    tx.execute(sql`
      insert into scan_events (qr_id, user_id, medium, visitor_hash, device_class)
      select ${dest.qrId}::uuid, ${dest.userId}::uuid, ${medium}::scan_medium, ${hash}::bytea, ${deviceClass(ua)}::device_class
      where not exists (
        select 1 from scan_events
        where qr_id = ${dest.qrId}::uuid and visitor_hash = ${hash}::bytea
          and created_at > now() - ${debounce}::interval
      )`),
  );
}

/**
 * `count: false` is for /setup/{id}/open, where /setup sends a card that went live after /q or /t sent
 * the visitor there (or /setup opened directly): the same answers, but no scan is counted again.
 */
export async function scanResponse(req: Request, rawId: string, medium: Medium, opts: { count?: boolean } = {}): Promise<Response> {
  const publicId = parsePublicId(rawId);
  if (!publicId) return plain(404, "This code isn't valid.");
  const count = opts.count ?? true;
  try {
    const ip = clientIp(req);
    // Every redirect to /setup carries the same marker, so unknown and known ids still get identical
    // answers. /setup uses it to skip counting an unknown id this handler already counted.
    const toSetup = () => redirect(`/setup/${publicId}`, [countedMarker(publicId, ip)]);
    const dest = await destinationFor(publicId);
    if (dest) {
      if (count) {
        try {
          await countScan(req, dest, medium);
        } catch (error) {
          // A lost count must never break the scan.
          log.error("scan count failed", { medium, error });
        }
      }
      if (dest.published) {
        // The page marker lets this scan open its page, links and alerts even when the network is over
        // the unknown page address limit (src/server/scan/unknown-slugs.ts).
        const cookies = pageMarkers(dest.slug, ip);
        if (count) cookies.unshift(serializeCookie(SOURCE_COOKIE, medium, { maxAge: SOURCE_SECONDS, path: "/api/events", sameSite: "Lax" }));
        return redirect(`/p/${dest.slug}`, cookies);
      }
      return toSetup();
    }
    if (!(await cardExists(publicId))) {
      const gate = await noteUnknownId(ip);
      if (gate.blocked) {
        return plain(429, "Too many codes checked from this network. Please try again later.", { "Retry-After": String(gate.retryAfter) });
      }
    }
    return toSetup();
  } catch (error) {
    log.error("scan failed", { medium, error });
    return plain(503, "Please try again in a moment.", { "Retry-After": "5" });
  }
}
