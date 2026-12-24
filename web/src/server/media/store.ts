import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import sharp, { type WebpOptions } from "sharp";
import { config } from "../config";
import { withUser } from "../db/context";
import { media } from "../db/schema";
import { LIMITS } from "../limits";
import { log } from "../log";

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
 * - stored as ${MEDIA_DIR}/{random uuid}.webp outside the app directory and served from /media/{uuid}.webp
 *   with image/webp and nosniff (src/app/media/[file]/route.ts);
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

export const mediaDir = () => path.resolve(config().MEDIA_DIR);
export const mediaFile = (id: string) => {
  if (!MEDIA_ID.test(id)) throw new Error("media: bad id");
  return path.join(mediaDir(), `${id}.webp`);
};
export const mediaUrl = (id: string) => `/media/${id}.webp`;

export type Processed = { data: Buffer; width: number; height: number };

/** Decodes and re-encodes; throws when the bytes are not a readable PNG, JPEG or WebP. */
export async function reencode(input: Buffer, kind: MediaKind): Promise<Processed> {
  const format = sniff(input);
  if (!format) throw new Error("media: unknown type");
  const image = sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", animated: false });
  const meta = await image.metadata();
  if (meta.format !== format) throw new Error("media: type does not match its bytes");
  const cap = MEDIA_CAPS[kind];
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

/** Re-encodes, writes the file, then records it (within the user's 50 MB) in one transaction. */
export async function storeUpload(userId: string, kind: MediaKind, input: Buffer): Promise<UploadResult> {
  if (input.length > MAX_UPLOAD_BYTES) return { kind: "refused", status: 413, error: TEXT.tooBig };
  if (!sniff(input)) return { kind: "refused", status: 415, error: TEXT.badType };
  let image: Processed;
  try {
    image = await reencode(input, kind);
  } catch (error) {
    log.warn("image upload refused", { kind, error: error instanceof Error ? error.message : "unknown" });
    return { kind: "refused", status: 415, error: TEXT.unreadable };
  }

  const id = randomUUID();
  const file = mediaFile(id);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  await writeFile(temp, image.data, { flag: "wx", mode: 0o640 });
  await rename(temp, file);

  try {
    const stored = await withUser(userId, async (tx) => {
      // One upload at a time per user, so two parallel uploads can't both slip under the quota.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`media:${userId}`}, 0))`);
      const [used] = await tx
        .select({ bytes: sql<number>`coalesce(sum(${media.bytes}), 0)::bigint` })
        .from(media)
        .where(eq(media.userId, userId));
      if (Number(used?.bytes ?? 0) + image.data.length > LIMITS.imageUpload.totalBytes) return false;
      await tx.insert(media).values({ id, userId, kind, bytes: image.data.length, width: image.width, height: image.height });
      return true;
    });
    if (!stored) {
      await unlink(file).catch(() => {});
      return { kind: "refused", status: 429, error: TEXT.quota };
    }
  } catch (error) {
    await unlink(file).catch(() => {});
    throw error;
  }
  return { kind: "ok", id, url: mediaUrl(id), width: image.width, height: image.height, bytes: image.data.length, mediaKind: kind };
}
