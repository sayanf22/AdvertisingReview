import { linkHref } from "@/lib/link-href";
import { readCookie } from "@/server/http/cookies";
import { clientIp } from "@/server/http/ip";
import { log } from "@/server/log";
import { isBot, isPrefetch } from "@/server/scan/bots";
import { noteUnknownSlug, PAGE_COOKIE, pageLookupsBlocked } from "@/server/scan/unknown-slugs";
import { countClick } from "@/server/tracking/count";
import { livePage } from "@/server/tracking/live-page";

/**
 * GET /go/{slug}/{linkId}: counted redirect for a page's https buttons (plan section 10, D20). The
 * target is read from the published page in the database, never from the request, so this is not an
 * open redirect: it only goes where the page owner's own button goes. Link ids are only unique within
 * a page, hence the slug. Counted like scans: GET only, no prefetch or bots, one per visitor per 30 s.
 *
 *   302 Location: the button's https/http URL    (no-store)
 *   404 for unknown pages or links, pages that are no longer active, and tel:/mailto:/empty buttons,
 *       and for every page while the network is over the unknown-address limit (an unknown page
 *       counts), unless the visit has this page's marker from a card scan or the page's robot check
 */

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string; linkId: string }> };

const headers = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function missing() {
  return new Response("This link isn't available.", { status: 404, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
}

async function handle(req: Request, ctx: Ctx) {
  const { slug, linkId } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(linkId)) return missing();
  try {
    const ip = clientIp(req);
    if (await pageLookupsBlocked(ip, slug, readCookie(req, PAGE_COOKIE))) return missing();
    const page = await livePage(slug);
    if (!page) {
      await noteUnknownSlug(ip);
      return missing();
    }
    const link = page.profile.links.find((l) => l.id === linkId);
    if (!link) return missing();
    const href = linkHref(link);
    if (!/^https?:\/\//i.test(href)) return missing();
    let target: string;
    try {
      target = new URL(href).toString();
    } catch {
      return missing();
    }
    const ua = req.headers.get("user-agent") ?? "";
    if (req.method === "GET" && !isPrefetch(req.headers) && !isBot(ua)) {
      await countClick(page, link, false, ip, ua).catch((error) => log.error("click count failed", { error }));
    }
    return new Response(null, { status: 302, headers: { ...headers, Location: target } });
  } catch (error) {
    log.error("link redirect failed", { error });
    return new Response("Please try again in a moment.", { status: 503, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "Retry-After": "5" } });
  }
}

export const GET = handle;
/** Same redirect, never counted. */
export const HEAD = handle;
