import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";

/**
 * Unknown page addresses per network (LIMITS.pages, plan section 9). Page slugs come from business
 * names, so a script can try names or number plates one after another, and Gaadi Hatao pages show the
 * car owner's name and number. /p/{slug}, /go/{slug}/{linkId} and POST /api/alerts/{slug} count every
 * slug without a live page. Past the limit all three answer as for an unknown page, real pages too,
 * until the 10-minute window ends, so the answers no longer tell which addresses exist.
 * People open pages through their QR or a shared link, so they almost never meet an unknown address.
 * Like every limit, a database error is thrown and the request fails closed.
 */
const unknown = () => limiter("page_unknown_slug", LIMITS.pages.unknownSlugsPerIp);

/** True while this network is over the limit: every page address then answers as unknown. */
export async function pageLookupsBlocked(ip: string): Promise<boolean> {
  return (await unknown().isOver(ip)).over;
}

/** Counts one address without a live page for this network. */
export async function noteUnknownSlug(ip: string): Promise<void> {
  await unknown().consume(ip);
}
