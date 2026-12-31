import { eq } from "drizzle-orm";
import { withSystem } from "../db/context";
import { media } from "../db/schema";
import { mediaStorage } from "./storage";
import { mediaName } from "./store";
/**
 * Reads an image for GET /media/{file} (src/app/media/[file]/route.ts):
 *
 * - only an id with a media row is read from the store. An unknown, made-up or erased id costs one
 *   indexed lookup on the local database and no read (with R2: no request to the bucket), and a deleted
 *   row hides its file at once, even before the file itself is gone;
 * - the 320 px name is looked up only for dish photos; any other kind answers with the full image at once.
 *   A dish photo without a small copy (uploaded before it existed) answers with the full image;
 * - with MEDIA_STORAGE=r2, images served recently stay in this process's memory (at most CACHE_BYTES,
 *   least recently used out first), so repeated requests don't each cost an R2 read and a round trip.
 *   The row check runs before the memory is used, so erasure and clean-up still take effect at once.
 *
 * The id comes from the URL, checked against the strict uuid pattern by the route; the query returns only
 * the kind, so the system context reveals nothing else about the upload.
 */
const CACHE_BYTES = 64 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let cachedBytes = 0;
function remember(key: string, data: Buffer) {
  if (cache.has(key) || data.length > CACHE_BYTES / 8) return;
  cache.set(key, data);
  cachedBytes += data.length;
  for (const [oldest, bytes] of cache) {
    if (cachedBytes <= CACHE_BYTES) break;
    cache.delete(oldest);
    cachedBytes -= bytes.length;
  }
}
export async function readMedia(id: string, small: boolean): Promise<Buffer | null> {
  const [row] = await withSystem((tx) => tx.select({ kind: media.kind }).from(media).where(eq(media.id, id)).limit(1));
  if (!row) return null;
  const storage = mediaStorage();
  const wantSmall = small && row.kind === "dish";
  const key = mediaName(id, wantSmall);
  const useCache = storage.driver === "r2";
  const hit = useCache ? cache.get(key) : undefined;
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const data = wantSmall ? ((await storage.get(key)) ?? (await storage.get(mediaName(id)))) : await storage.get(key);
  if (data && useCache) remember(key, data);
  return data;
}
