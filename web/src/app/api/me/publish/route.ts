import { readNoFields, userRoute } from "@/server/auth/guard";
import { json, notFound, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { publishDraft } from "@/server/profiles/publish";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/me/publish (no body, or {}): draft → published (plan section 11.1), then the cached
 * /p/{slug} data and the /q, /t cache entry are expired so the next visit and the next scan show the
 * new version at once.
 *   200 {ok: true, slug, publishedAt, publishedVersion}
 *   400 {error}  the draft breaks a rule, or uses an image that isn't this user's
 *   409 {error}  no draft yet, or the account or card is not active (suspended)
 *   429          more than 10 publishes a minute or 200 a day (each writes an audit row)
 */

const perMinute = () => limiter("publish_user", LIMITS.publish.perUserMinute);
const perDay = () => limiter("publish_user_day", LIMITS.publish.perUserDay);

export const POST = userRoute(async (req, _ctx, user) => {
  await readNoFields(req);
  const minute = await perMinute().consume(user.userId);
  if (!minute.allowed) return tooMany(minute.retryAfter);
  const day = await perDay().consume(user.userId);
  if (!day.allowed) return tooMany(day.retryAfter);
  const result = await publishDraft(user.userId, user.ip);
  if (result.kind === "not_found") return notFound();
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, slug: result.slug, publishedAt: result.publishedAt, publishedVersion: result.publishedVersion });
});
