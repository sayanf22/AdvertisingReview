import { z } from "zod";
import { linkUrlAllowed } from "@/lib/profile-schema";
import { aiPrefill } from "@/server/ai/prefill";
import { userRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { badRequest, json, tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { limiter } from "@/server/ratelimit";

/**
 * POST /api/me/ai-prefill {values: {website?, instagram?, whatsapp?, maps?}} (each at most 300
 * characters, at least one filled) → {profile, source: "ai" | "fallback", website}
 *   profile  the current draft with the AI text and buttons applied (not saved; the editor shows it and
 *            the user applies and saves it)
 *   source   "fallback" = the deterministic pre-fill (no DeepSeek key, or DeepSeek failed)
 *   website  "read" | "skipped" | "blocked" (not a public https address) | "unavailable"
 *   400 {error}  no link, or a link the editor would refuse
 *   409 {error}  no page type chosen yet
 *   429 {error}  10 runs a day
 */

const value = z.string().max(300).optional();
const body = z.strictObject({ values: z.strictObject({ website: value, instagram: value, whatsapp: value, maps: value }) });
const runs = () => limiter("ai_prefill_user", LIMITS.aiBuilderPerDay);

export const POST = userRoute(async (req, _ctx, user) => {
  const { values } = await readJson(req, body);
  const filled = Object.values(values).filter((v) => v?.trim());
  if (filled.length === 0) return badRequest("Add at least one link.");
  if (!filled.every((v) => linkUrlAllowed(v!))) return badRequest("Check the links and try again.");
  const quota = await runs().consume(user.userId);
  if (!quota.allowed) return tooMany(quota.retryAfter, "You've used AI pre-fill 10 times today. Try again tomorrow.");
  const result = await aiPrefill(user.userId, values);
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  return json({ profile: result.profile, source: result.source, website: result.website });
});
