import type { LivePage } from "./live-page";

/**
 * In-process cache of live pages by slug for beacons, /go links and alerts (review #5): 60 seconds,
 * cleared through refreshCardAndPage on publish, suspend, reactivate, replace, switch off/on, add cards
 * and erase. Only the web process serves these requests, so a per-process map is enough. Slugs without
 * a live page are never cached (their lookups count toward the unknown-address limit).
 */

const TTL_MS = 60_000;
const MAX_ENTRIES = 5_000;

type Entry = { page: LivePage; expires: number };
const store: Map<string, Entry> = ((globalThis as { __dttLivePageCache?: Map<string, Entry> }).__dttLivePageCache ??= new Map());

export function cachedLivePage(slug: string, now = Date.now()): LivePage | null {
  const entry = store.get(slug);
  if (!entry) return null;
  if (entry.expires <= now) {
    store.delete(slug);
    return null;
  }
  return entry.page;
}

export function cacheLivePage(page: LivePage, now = Date.now()) {
  if (!store.has(page.slug) && store.size >= MAX_ENTRIES) {
    // Oldest first (Map keeps insertion order).
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(page.slug, { page, expires: now + TTL_MS });
}

/** Call after anything that changes whether a page is live or what it holds (also an old slug). */
export function forgetLivePage(opts: { slug?: string | null; profileId?: string | null }) {
  if (opts.slug) store.delete(opts.slug);
  if (!opts.profileId) return;
  for (const [slug, entry] of store) if (entry.page.profileId === opts.profileId) store.delete(slug);
}
