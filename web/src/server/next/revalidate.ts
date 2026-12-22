import { revalidateTag } from "next/cache";
import { log } from "../log";
import { forgetDestination } from "../scan/cache";

/**
 * After a change to where a card goes or what a page shows (publish, suspend, reactivate, replace
 * card): drop the scan cache entries and expire the cached /p/{slug} render at once (plan section 11.1).
 * Next-only (next/cache): call from route handlers and server actions, never from the worker.
 */
export function refreshCardAndPage(opts: { publicIds?: string[]; profileId?: string | null }) {
  forgetDestination(...(opts.publicIds ?? []));
  if (!opts.profileId) return;
  try {
    revalidateTag(`profile:${opts.profileId}`, { expire: 0 });
  } catch (error) {
    log.warn("could not revalidate the page cache", { error });
  }
}
