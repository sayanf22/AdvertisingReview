import { sql } from "drizzle-orm";
import { googleReviewUrlAllowed } from "@/lib/google-review";
import { withSystem } from "../db/context";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import { isBot, isPrefetch } from "../scan/bots";
import { noteUnknownSlug, pageLookupsBlocked } from "../scan/unknown-slugs";
import { verifyTurnstile } from "../turnstile";
import { visitorOf } from "../tracking/count";
import { livePage } from "../tracking/live-page";

/**
 * POST /api/reviews/{slug}: a visitor rates a Business or QR Menu page with 1-5 stars (the page's star
 * rating block). 4-5 stars are recorded on the tap and the answer carries the shop's Google review link
 * from the published page (re-checked with the allowlist in src/lib/google-review.ts); 1-3 stars are
 * recorded with the visitor's optional note, and that answer never mentions Google.
 *
 * Order: unknown-address block → live page with the block on (else counted as an unknown address) →
 * per-network limit → per-page-and-visitor limit → Turnstile (every request) → insert. Both limits are
 * consumed before Turnstile, so requests without a token use up their own budget. Bots and link
 * previews get the normal answer and nothing is stored. The same visitor (daily visitor hash, no IP
 * stored) rating the same page again within 10 minutes gets the same answer and is not stored; an
 * advisory lock makes parallel taps count once.
 */

export const TEXT = {
  tooMany: "Too many ratings from this network. Please try again in a few minutes.",
} as const;

const perIp = () => limiter("review_ip", LIMITS.reviews.perIpHour);
const perPageAndVisitor = () => limiter("review_page_visitor", LIMITS.reviews.perPageAndVisitor);

export type RatingInput = { stars: number; message?: string; turnstileToken?: string };

export type RatingResult =
  | { kind: "ok"; stars: number; redirect: string | null }
  | { kind: "not_found" }
  | { kind: "turnstile" }
  | { kind: "limited"; retryAfter: number; error: string };

/** The Google review link to send a 4-5 star visitor to, or null when the page has none (or it fails the allowlist). */
function googleLink(url: string | undefined): string | null {
  if (!url || !googleReviewUrlAllowed(url)) return null;
  return new URL(url.trim()).href;
}

/** `pageMarker`: the request's page marker cookie (a card scan or the page's robot check set it). */
export async function submitRating(
  slug: string,
  input: RatingInput,
  ip: string,
  userAgent: string,
  headers: Headers,
  pageMarker?: string | null,
): Promise<RatingResult> {
  if (await pageLookupsBlocked(ip, slug, pageMarker)) return { kind: "not_found" };
  const page = await livePage(slug);
  const kind = page?.profile.kind;
  if (!page || (kind !== "business" && kind !== "menu") || page.profile.reviews?.enabled !== true) {
    await noteUnknownSlug(ip);
    return { kind: "not_found" };
  }

  const visitor = await visitorOf(ip, userAgent);
  const network = await perIp().consume(ip);
  if (!network.allowed) return { kind: "limited", retryAfter: network.retryAfter, error: TEXT.tooMany };
  const mine = await perPageAndVisitor().consume(`${page.profileId}:${visitor.hash.toString("hex")}`);
  if (!mine.allowed) return { kind: "limited", retryAfter: mine.retryAfter, error: TEXT.tooMany };
  if (!(await verifyTurnstile(input.turnstileToken, { ip, action: "page_rating" }))) return { kind: "turnstile" };

  const high = input.stars >= 4;
  if (!isBot(userAgent) && !isPrefetch(headers)) {
    const message = high ? null : input.message?.trim() || null;
    const lockKey = `${page.profileId}${visitor.hash.toString("hex")}`;
    const window = `${LIMITS.reviews.duplicateWindowSeconds} seconds`;
    await withSystem(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`);
      await tx.execute(sql`
        insert into page_reviews (profile_id, user_id, stars, message, visitor_hash)
        select ${page.profileId}::uuid, ${page.userId}::uuid, ${input.stars}, ${message}, ${visitor.hash}::bytea
        where not exists (
          select 1 from page_reviews
          where profile_id = ${page.profileId}::uuid and visitor_hash = ${visitor.hash}::bytea
            and created_at > now() - ${window}::interval
        )`);
    });
  }
  return { kind: "ok", stars: input.stars, redirect: high ? googleLink(page.profile.reviews.googleUrl) : null };
}
