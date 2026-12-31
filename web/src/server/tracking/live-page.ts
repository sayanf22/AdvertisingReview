import { and, eq, exists, isNotNull, sql } from "drizzle-orm";
import type { ProfileKind, ProfileLink } from "@/lib/types";
import { withSystem } from "../db/context";
import { profiles, qrCodes, users } from "../db/schema";
import { cachedLivePage, cacheLivePage } from "./live-page-cache";

/**
 * The live page behind a public beacon, link or alert (plan section 10, D20, D28): published, the
 * account approved and at least one of its cards active (FEAT-001: several cards per account). Anything
 * else is "no page" and nothing is counted. Read in the system context because these requests have no
 * session; only the published version is read, and only the fields these requests use (review #5).
 * Live pages are cached 60 s per slug (live-page-cache.ts). `qrId` is the page's main card, which
 * shared-link views and alerts are counted on.
 */

export type LivePageFields = {
  kind: ProfileKind;
  links: ProfileLink[];
  vehicle?: { messages: string[]; plate: string };
  /** Star rating block, Business and QR Menu pages only. */
  reviews?: { enabled: boolean; googleUrl: string };
};
export type LivePage = { profileId: string; qrId: string; userId: string; slug: string; profile: LivePageFields };

export const SLUG = /^[a-z0-9-]{1,60}$/;

type Projection = {
  kind: ProfileKind;
  links: ProfileLink[];
  vehicle: { messages: string[] | null; plate: string | null } | null;
  reviews: { enabled: boolean | null; googleUrl: string | null } | null;
};

/**
 * The part of `published` a beacon, /go link, alert or star rating needs: kind, links, the car's messages and
 * plate, and (Business and QR Menu only) the star rating setting.
 */
export const LIVE_PAGE_FIELDS = sql<Projection | null>`case when ${profiles.published} is null then null else jsonb_build_object(
  'kind', ${profiles.published}->'kind',
  'links', coalesce(${profiles.published}->'links', '[]'::jsonb),
  'vehicle', case when ${profiles.published}->>'kind' = 'vehicle'
    then jsonb_build_object('messages', ${profiles.published}->'vehicle'->'messages', 'plate', ${profiles.published}->'vehicle'->'plate') end,
  'reviews', case when ${profiles.published}->>'kind' in ('business', 'menu') and jsonb_typeof(${profiles.published}->'reviews') = 'object'
    then jsonb_build_object('enabled', ${profiles.published}->'reviews'->'enabled', 'googleUrl', ${profiles.published}->'reviews'->'googleUrl') end
) end`;

export async function livePage(slug: string): Promise<LivePage | null> {
  if (!SLUG.test(slug)) return null;
  const cached = cachedLivePage(slug);
  if (cached) return cached;
  const [row] = await withSystem((tx) =>
    tx
      .select({ profileId: profiles.id, qrId: profiles.qrId, userId: profiles.userId, slug: profiles.slug, page: LIVE_PAGE_FIELDS })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .where(
        and(
          eq(profiles.slug, slug),
          isNotNull(profiles.published),
          eq(users.status, "approved"),
          exists(
            tx
              .select({ one: qrCodes.id })
              .from(qrCodes)
              .where(and(eq(qrCodes.accountId, profiles.userId), eq(qrCodes.status, "active"))),
          ),
        ),
      ),
  );
  if (!row?.page) return null;
  const { kind, links, vehicle, reviews } = row.page;
  const profile: LivePageFields = { kind, links: links ?? [] };
  if (vehicle) profile.vehicle = { messages: vehicle.messages ?? [], plate: vehicle.plate ?? "" };
  if (reviews) profile.reviews = { enabled: reviews.enabled === true, googleUrl: typeof reviews.googleUrl === "string" ? reviews.googleUrl : "" };
  const page: LivePage = { profileId: row.profileId, qrId: row.qrId, userId: row.userId, slug: row.slug, profile };
  cacheLivePage(page);
  return page;
}
