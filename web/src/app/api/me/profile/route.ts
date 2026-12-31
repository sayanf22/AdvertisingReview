import { z } from "zod";
import { PROFILE_MAX_BYTES } from "@/lib/profile-schema";
import { userRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { json, notFound, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { getProfileState, saveDraft } from "@/server/profiles/drafts";
import { limiter } from "@/server/ratelimit";

/**
 * The signed-in user's page draft (plan section 11.1).
 *
 * GET → {draft: Profile | null, publishedAt: string | null, hasUnpublishedChanges, slug}
 *       (draft is null until a page type is chosen)
 * PUT {draft: Profile} → {publishedAt, hasUnpublishedChanges, slug} after saving (no draft: the editor
 *       has what it sent, and autosave runs every 800 ms). Draft only: visitors never see it.
 *   400 {error}  the page breaks a rule (profile schema, an image that isn't this user's, wrong type)
 *   409 {error}  no page type chosen yet
 *   429          more than 60 saves a minute
 */

const body = z.strictObject({ draft: z.unknown() });
const saves = () => limiter("profile_save_user", LIMITS.profileSavePerMinute);

export const GET = userRoute(async (_req, _ctx, user) => {
  const state = await getProfileState(user.userId);
  return state ? json(state) : notFound();
});

export const PUT = userRoute(async (req, _ctx, user) => {
  const quota = await saves().consume(user.userId);
  if (!quota.allowed) return tooMany(quota.retryAfter);
  const input = await readJson(req, body, PROFILE_MAX_BYTES + 1024);
  const result = await saveDraft(user.userId, input.draft);
  if (result.kind === "not_found") return notFound();
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  return json(result.state);
});
