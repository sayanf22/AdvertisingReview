import { sql } from "drizzle-orm";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import type { Profile } from "@/lib/types";
import { withPublic } from "../db/context";

/**
 * Data for the live page /p/{slug} (plan section 11.1, plan.md D3). Only `profiles.published` is ever
 * read, through the SECURITY DEFINER function public_profile_by_slug, which never returns a draft and
 * returns no page for a suspended account or a card that is no longer active.
 *
 * Cached with `unstable_cache` in two steps so every change can expire it at once:
 *   slug → profile id     tag `slug:{slug}`                  (expired on first publish)
 *   profile id → page     tags `profile:{id}`, `slug:{slug}` (expired on publish, suspend,
 *                                                             reactivate and replace card)
 * src/server/next/revalidate.ts calls revalidateTag(tag, {expire: 0}), so the next request after a
 * change reads the database again.
 */

export type PublicPage =
  | { state: "live"; profileId: string; profile: Profile; publishedAt: string | null; version: number }
  | { state: "inactive"; profileId: string }
  | { state: "none" };

type Row = {
  profile_id: string;
  slug: string;
  published: Profile | null;
  published_at: string | Date | null;
  published_version: number;
  page_active: boolean;
};

const SLUG = /^[a-z0-9-]{1,60}$/;

async function lookup(slug: string): Promise<Row | null> {
  const res = await withPublic((tx) => tx.execute<Row>(sql`select * from public_profile_by_slug(${slug})`));
  return res.rows[0] ?? null;
}

const profileIdFor = (slug: string) =>
  unstable_cache(async () => (await lookup(slug))?.profile_id ?? null, ["public-page-slug", slug], { tags: [`slug:${slug}`] })();

const pageFor = (profileId: string, slug: string) =>
  unstable_cache(
    async (): Promise<PublicPage> => {
      const row = await lookup(slug);
      if (!row || row.profile_id !== profileId) return { state: "none" };
      if (!row.page_active || !row.published) return { state: "inactive", profileId };
      const at = row.published_at;
      return {
        state: "live",
        profileId,
        profile: forVisitors({ ...row.published, slug: row.slug }),
        publishedAt: at === null ? null : new Date(at).toISOString(),
        version: row.published_version,
      };
    },
    ["public-page", profileId, slug],
    { tags: [`profile:${profileId}`, `slug:${slug}`] },
  )();

/**
 * Sec doc 6b-1: only the active menu mode is rendered, so the other list is not sent to visitors
 * (the editor keeps both in the draft so switching never loses work).
 */
export function forVisitors(profile: Profile): Profile {
  if (profile.kind !== "menu") return profile;
  return (profile.menuMode ?? "pages") === "pages" ? { ...profile, menu: [] } : { ...profile, menuPages: [] };
}

/** The live page for a slug (deduplicated per request for generateMetadata + the page). */
export const publicPage = cache(async (slug: string): Promise<PublicPage> => {
  if (!SLUG.test(slug)) return { state: "none" };
  const profileId = await profileIdFor(slug);
  if (!profileId) return { state: "none" };
  return pageFor(profileId, slug);
});
