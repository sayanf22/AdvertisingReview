import { z } from "zod";
import { SESSION_COOKIES } from "@/lib/brand";
import { linkHref } from "@/lib/link-href";
import { getSession } from "@/server/auth/session";
import { readCookie, serializeCookie } from "@/server/http/cookies";
import { clientIp } from "@/server/http/ip";
import { isSameOrigin } from "@/server/http/origin";
import { readJson } from "@/server/http/request";
import { route } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";
import { isBot, isPrefetch } from "@/server/scan/bots";
import { SOURCE_COOKIE } from "@/server/scan/handle";
import { countClick, countLinkView } from "@/server/tracking/count";
import { livePage } from "@/server/tracking/live-page";

/**
 * POST /api/events: the public page beacon (src/lib/analytics-track.ts, sec doc 6c, plan section 10,
 * D20). Unauthenticated, so: at most 2 KB, a strict shape, only published live pages, bots and prefetch
 * ignored, 300 per hour per IP (excess silently dropped), cross-site posts dropped. Always 204 unless
 * the body is malformed (400): the answer never says whether anything was counted.
 *
 *   {type: "view", slug, source}          counted as a "Shared link" view unless the visit came through
 *                                         /q or /t (dtt_src cookie, already counted as a scan or tap);
 *                                         `source` from the browser is not trusted
 *   {type: "click", slug, linkId, kind}   counted (approximate) only for tel: and mailto: buttons; https
 *                                         buttons are counted exactly by /go/{slug}/{linkId}
 *   {type: "alert", slug, message}        accepted and ignored: alerts are counted by POST /api/alerts/{slug}
 *
 * Nothing is counted for a signed-in owner or staff member (console previews).
 */

const slug = z.string().regex(/^[a-z0-9-]{1,60}$/);
const at = z.number().optional();
const event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("view"), slug, source: z.enum(["qr", "nfc", "link"]), at }),
  z.strictObject({ type: z.literal("click"), slug, linkId: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), kind: z.string().max(20), at }),
  z.strictObject({ type: z.literal("alert"), slug, message: z.string().max(200), at }),
]);

const MAX_BYTES = 2 * 1024;
const perIp = () => limiter("events_ip", LIMITS.eventsPerIpHour);
const noContent = (headers?: HeadersInit) => new Response(null, { status: 204, headers: { "Cache-Control": "no-store", ...headers } });

/** A signed-in owner or staff member previewing a page from the console: not a visitor. */
async function fromConsole(req: Request): Promise<boolean> {
  if (!SESSION_COOKIES.some((name) => readCookie(req, name) !== null)) return false;
  const session = await getSession(req.headers);
  return !!session && session.user.role !== "user";
}

export const POST = route(async (req) => {
  if (!isSameOrigin(req)) return noContent();
  const input = await readJson(req, event, MAX_BYTES);
  const ua = req.headers.get("user-agent") ?? "";
  if (input.type === "alert" || isBot(ua) || isPrefetch(req.headers)) return noContent();
  if (await fromConsole(req)) return noContent();

  // The scan already counted this visit: clear the marker and count nothing more.
  const viaScan = input.type === "view" && readCookie(req, SOURCE_COOKIE) !== null;
  const clear = viaScan ? { "Set-Cookie": serializeCookie(SOURCE_COOKIE, "", { maxAge: 0, path: "/api/events", sameSite: "Lax" }) } : undefined;
  if (viaScan) return noContent(clear);

  const ip = clientIp(req);
  if (!(await perIp().consume(ip)).allowed) return noContent();
  const page = await livePage(input.slug);
  if (!page) return noContent();

  if (input.type === "view") {
    await countLinkView(page, ip, ua);
    return noContent();
  }
  const link = page.profile.links.find((l) => l.id === input.linkId);
  if (!link) return noContent();
  const href = linkHref(link);
  if (href.startsWith("tel:") || href.startsWith("mailto:")) await countClick(page, link, true, ip, ua);
  return noContent();
});
