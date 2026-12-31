import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import sharp, { type WebpOptions } from "sharp";
import { withUser } from "../db/context";
import { media } from "../db/schema";
import { LIMITS } from "../limits";
import { log } from "../log";
import { SMALL_MEDIA_WIDTH } from "@/lib/media-src";
import { mediaStorage, otherMediaStorage, type MediaStorage } from "./storage";

/**
 * Image uploads (plan threat 21, sec doc 5 and 6b-1, D18). The browser resizes to WebP first; the server
 * never trusts that:
 *
 * - at most 2 MB per file;
 * - the type comes from the first bytes only (PNG, JPEG or WebP); names and declared types are ignored,
 *   so SVG, HTML, PDF and HEIC renamed to .png are refused;
 * - every image is decoded and re-encoded with sharp: EXIF rotation applied, then all metadata dropped
 *   (EXIF, GPS, ICC, XMP), only the first frame, at most 40 megapixels decoded, long side capped per kind,
 *   WebP as set in WEBP below;
 * - stored as {random uuid}.webp in the media store (src/server/media/storage.ts: ${MEDIA_DIR} outside the
 *   app directory, or the private R2 bucket with MEDIA_STORAGE=r2) and always served by the app from
 *   /media/{uuid}.webp with image/webp and nosniff (src/app/media/[file]/route.ts); a dish photo also gets
 *   {uuid}-320.webp, the same encode at 320 px, for the page's srcset (both files count towards the quota);
 * - 20 uploads an hour and 50 MB stored per user (src/server/limits.ts).
 */

export const MEDIA_KINDS = ["logo", "bg", "gallery", "menu_page", "dish"] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
/** Long-side caps in pixels (sec doc 6b-1; gallery = the editor's own 1080). */
export const MEDIA_CAPS: Record<MediaKind, number> = { logo: 512, bg: 1600, gallery: 1080, menu_page: 2000, dish: 800 };
const MAX_INPUT_PIXELS = 40_000_000;
/**
 * The stored WebP, tuned on a 12 MP phone photo with SSIMULACRA 2.1 (tests/unit/media-quality.test.ts,
 * tests/e2e/media-quality.spec.ts). Quality 90 is the lowest that scores 80 or more for every kind, which the
 * metric's authors map to "not noticeable side by side at 1:1"; smart chroma subsampling keeps coloured edges
 * and text clean; effort 6 makes files about 10% smaller than the default 4 for about 0.15 s more CPU on a
 * 1600 px menu page.
 */
const WEBP: WebpOptions = { quality: 90, smartSubsample: true, effort: 6 };

export const MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const TEXT = {
  tooBig: "This image is too big. The limit is 2 MB.",
  badType: "Use a PNG, JPG or WebP image.",
  unreadable: "We couldn't read this image. Try another one.",
  hourly: "You've uploaded a lot of images. Try again in a while.",
  quota: "You've reached the 50 MB limit for images. Remove some photos and try again.",
} as const;

type Format = "png" | "jpeg" | "webp";

/** The real image type from the magic bytes, or null. */
export function sniff(data: Uint8Array): Format | null {
  const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** The stored name of an upload, or of its small copy (`{id}-320.webp`, dish photos only). */
export const mediaName = (id: string, small = false) => {
  if (!MEDIA_ID.test(id)) throw new Error("media: bad id");
  return small ? `${id}-${SMALL_MEDIA_WIDTH}.webp` : `${id}.webp`;
};

/** Deletes an upload and its small copy (a missing file is fine). */
export async function removeMedia(storage: MediaStorage, id: string): Promise<void> {
  await storage.remove(mediaName(id));
  await storage.remove(mediaName(id, true));
}
/**
 * Deletes an upload and its small copy from the media store and from the other store (otherMediaStorage:
 * the copies a switch to R2, or a rollback, leaves behind), so clean-up and erasure leave no copy on the
 * VPS disk or in the bucket. A failure in the other store is logged; its file has no row any more, so
 * the next nightly clean-up deletes it as an orphan. A failure in the media store is thrown.
 */
export async function removeMediaEverywhere(id: string, main = mediaStorage(), other = otherMediaStorage()): Promise<void> {
  if (other) await removeMedia(other, id).catch((error: unknown) => log.warn("media delete in the other store failed", { error }));
  await removeMedia(main, id);
}
export const mediaUrl = (id: string) => `/media/${id}.webp`;

export type Processed = { data: Buffer; width: number; height: number };

/** Decodes and re-encodes; throws when the bytes are not a readable PNG, JPEG or WebP. */
export async function reencode(input: Buffer, kind: MediaKind, cap = MEDIA_CAPS[kind]): Promise<Processed> {
  const format = sniff(input);
  if (!format) throw new Error("media: unknown type");
  const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false });
  const meta = await image.metadata();
  if (meta.format !== format) throw new Error("media: type does not match its bytes");
  const { data, info } = await image
    .rotate()
    .resize({ width: cap, height: cap, fit: "inside", withoutEnlargement: true })
    .webp(WEBP)
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

export type UploadResult =
  | { kind: "ok"; id: string; url: string; width: number; height: number; bytes: number; mediaKind: MediaKind }
  | { kind: "refused"; status: 413 | 415 | 429; error: string };

/** Re-encodes, writes it to the media store, then records it (within the user's 50 MB) in one transaction. */
export async function storeUpload(userId: string, kind: MediaKind, input: Buffer): Promise<UploadResult> {
  if (input.length > MAX_UPLOAD_BYTES) return { kind: "refused", status: 413, error: TEXT.tooBig };
  if (!sniff(input)) return { kind: "refused", status: 415, error: TEXT.badType };
  let image: Processed;
  let small: Processed | null = null;
  try {
    image = await reencode(input, kind);
    // Dish photos show at 56-80 CSS px or about 13rem: the page asks for this copy through srcset.
    if (kind === "dish") small = await reencode(input, kind, SMALL_MEDIA_WIDTH);
  } catch (error) {
    log.warn("image upload refused", { kind, error: error instanceof Error ? error.message : "unknown" });
    return { kind: "refused", status: 415, error: TEXT.unreadable };
  }

  const id = randomUUID();
  const storage = mediaStorage();
  const bytes = image.data.length + (small?.data.length ?? 0);
  const cleanUp = () => removeMedia(storage, id).catch(() => {});

  try {
    await storage.put(mediaName(id), image.data);
    if (small) await storage.put(mediaName(id, true), small.data);
    const stored = await withUser(userId, async (tx) => {
      // One upload at a time per user, so two parallel uploads can't both slip under the quota.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`media:${userId}`}, 0))`);
      const [used] = await tx
        .select({ bytes: sql<number>`coalesce(sum(${media.bytes}), 0)::bigint` })
        .from(media)
        .where(eq(media.userId, userId));
      if (Number(used?.bytes ?? 0) + bytes > LIMITS.imageUpload.totalBytes) return false;
      await tx.insert(media).values({ id, userId, kind, bytes, width: image.width, height: image.height });
      return true;
    });
    if (!stored) {
      await cleanUp();
      return { kind: "refused", status: 429, error: TEXT.quota };
    }
  } catch (error) {
    await cleanUp();
    throw error;
  }
  return { kind: "ok", id, url: mediaUrl(id), width: image.width, height: image.height, bytes, mediaKind: kind };
}
