import { readNoFields, userRoute } from "@/server/auth/guard";
import { json, notFound } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { publishDraft } from "@/server/profiles/publish";

/**
 * POST /api/me/publish (no body, or {}): draft → published (plan section 11.1), then the cached
 * /p/{slug} data and the /q, /t cache entry are expired so the next visit and the next scan show the
 * new version at once.
 *   200 {ok: true, slug, publishedAt, publishedVersion}
 *   400 {error}  the draft breaks a rule, or uses an image that isn't this user's
 *   409 {error}  no draft yet, or the account or card is not active (suspended)
 */
export const POST = userRoute(async (req, _ctx, user) => {
  await readNoFields(req);
  const result = await publishDraft(user.userId, user.ip);
  if (result.kind === "not_found") return notFound();
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  refreshCardAndPage({ publicIds: [result.publicId], profileId: result.profileId, slug: result.slug });
  return json({ ok: true, slug: result.slug, publishedAt: result.publishedAt, publishedVersion: result.publishedVersion });
});
