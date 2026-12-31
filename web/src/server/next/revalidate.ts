import { revalidateTag } from "next/cache";
import { log } from "../log";
import { forgetDestination } from "../scan/cache";
import { forgetLivePage } from "../tracking/live-page-cache";

/**
 * After a change to where a card goes or what a page shows (publish, suspend, reactivate, replace
 * card): drop the scan cache and live-page cache entries (beacons, /go links, alerts) and expire the
 * cached /p/{slug} data at once (plan section 11.1).
 * The page data is cached under `profile:{id}` and `slug:{slug}` (src/server/next/public-page.ts); the
 * optional slug expires the slug's entries as well (publish passes it).
 * Next-only (next/cache): call from route handlers and server actions, never from the worker.
 */
export function refreshCardAndPage(opts: { publicIds?: string[]; profileId?: string | null; slug?: string | null }) {
  forgetDestination(...(opts.publicIds ?? []));
  forgetLivePage({ slug: opts.slug, profileId: opts.profileId });
  const tags = [opts.profileId && `profile:${opts.profileId}`, opts.slug && `slug:${opts.slug}`].filter((t): t is string => !!t);
  for (const tag of tags) {
    try {
      revalidateTag(tag, { expire: 0 });
    } catch (error) {
      log.warn("could not revalidate the page cache", { error });
    }
  }
}
