/**
 * In-process cache of where an active, published card goes (plan section 5 "Reliability", D19):
 * 60 seconds, cleared on publish, suspend, reactivate and replace card. Only the web process serves
 * scans, so a per-process map is enough. Unknown, unpublished and inactive cards are never cached.
 */

export type Destination = { qrId: string; userId: string; profileId: string; slug: string; published: boolean };

const TTL_MS = 60_000;
const MAX_ENTRIES = 20_000;

type Entry = { dest: Destination; expires: number };
const store: Map<string, Entry> = ((globalThis as { __dttScanCache?: Map<string, Entry> }).__dttScanCache ??= new Map());

export function cachedDestination(publicId: string, now = Date.now()): Destination | null {
  const entry = store.get(publicId);
  if (!entry) return null;
  if (entry.expires <= now) {
    store.delete(publicId);
    return null;
  }
  return entry.dest;
}

export function cacheDestination(publicId: string, dest: Destination, now = Date.now()) {
  if (!dest.published) return;
  if (store.size >= MAX_ENTRIES) {
    // Oldest first (Map keeps insertion order).
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(publicId, { dest, expires: now + TTL_MS });
}

/** Call after anything that changes where a card goes. */
export function forgetDestination(...publicIds: string[]) {
  for (const id of publicIds) store.delete(id);
}
