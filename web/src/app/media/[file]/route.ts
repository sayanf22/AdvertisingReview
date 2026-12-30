import { log } from "@/server/log";
import { mediaStorage } from "@/server/media/storage";
import { MEDIA_ID } from "@/server/media/store";

/**
 * GET /media/{uuid}.webp: an uploaded image (D18). Only strict `{uuid}.webp` and `{uuid}-320.webp` names
 * are looked up (no paths, no other extensions); files are always re-encoded WebP written by
 * POST /api/me/media. `-320` is the small copy of a dish photo; when there is none, the full image is
 * sent, and that answer never changes either (no image is resized here, so no request costs sharp CPU).
 * They are read from the media store (MEDIA_DIR, or the private R2 bucket with MEDIA_STORAGE=r2), so the
 * URL and the headers are the same for both. Ids are random and never reused, so the answer may be
 * cached for good.
 */

export const dynamic = "force-dynamic";

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-320)?\.webp$/;

function missing() {
  return new Response("Not found.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export async function GET(_req: Request, ctx: { params: Promise<{ file: string }> }) {
  const match = FILE.exec((await ctx.params).file);
  const id = match?.[1];
  if (!id || !MEDIA_ID.test(id)) return missing();
  let data: Buffer | null;
  try {
    const storage = mediaStorage();
    // A small copy that doesn't exist (logos, uploads made before it) is answered with the full image.
    data = match[2] ? ((await storage.get(`${id}-320.webp`)) ?? (await storage.get(`${id}.webp`))) : await storage.get(`${id}.webp`);
  } catch (error) {
    log.error("media read failed", { error });
    return missing();
  }
  if (!data) return missing();
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": "image/webp",
      "Content-Length": String(data.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=31536000, immutable",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cross-Origin-Resource-Policy": "same-site",
    },
  });
}
