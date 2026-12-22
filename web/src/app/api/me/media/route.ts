import { userRoute } from "@/server/auth/guard";
import { readBytes } from "@/server/http/request";
import { fail, HttpError, json, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { MAX_UPLOAD_BYTES, MEDIA_KINDS, type MediaKind, storeUpload, TEXT } from "@/server/media/store";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/me/media, multipart/form-data with exactly two fields: `file` (the image) and `kind`
 * (logo | bg | gallery | menu_page | dish). See src/server/media/store.ts for the rules.
 *
 *   201 {id, url: "/media/{id}.webp", width, height, bytes, kind}
 *       put `url` in the profile field (logoUrl, style.bgImage, gallery[].src, menuPages[].src,
 *       menu[].items[].img) and save the draft
 *   400 {error}  not multipart, or other fields
 *   413 {error}  over 2 MB
 *   415 {error}  not a PNG, JPEG or WebP by its bytes, or unreadable
 *   429 {error}  20 uploads an hour, or 50 MB stored
 */

/** Room for the multipart boundaries and part headers around a 2 MB file. */
const MAX_BODY = MAX_UPLOAD_BYTES + 16 * 1024;
const uploads = () => limiter("media_upload_user", LIMITS.imageUpload.perHour);
const tooBig = () => new HttpError(json({ error: TEXT.tooBig }, { status: 413 }));

async function readForm(req: Request): Promise<{ file: Buffer; kind: MediaKind }> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^multipart\/form-data;\s*boundary=/i.test(type)) throw fail.badRequest();
  const body = await readBytes(req, MAX_BODY, tooBig);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), { headers: { "content-type": type } }).formData();
  } catch {
    throw fail.badRequest();
  }
  const keys = [...form.keys()];
  if (keys.length !== 2 || !keys.includes("file") || !keys.includes("kind")) throw fail.badRequest();
  const file = form.get("file");
  const kind = form.get("kind");
  if (!(file instanceof Blob) || typeof kind !== "string" || !(MEDIA_KINDS as readonly string[]).includes(kind)) throw fail.badRequest();
  if (file.size > MAX_UPLOAD_BYTES) throw tooBig();
  return { file: Buffer.from(await file.arrayBuffer()), kind: kind as MediaKind };
}

export const POST = userRoute(async (req, _ctx, user) => {
  const quota = await uploads().consume(user.userId);
  if (!quota.allowed) return tooMany(quota.retryAfter, TEXT.hourly);
  const { file, kind } = await readForm(req);
  const result = await storeUpload(user.userId, kind, file);
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  return json({ id: result.id, url: result.url, width: result.width, height: result.height, bytes: result.bytes, kind: result.mediaKind }, { status: 201 });
});
