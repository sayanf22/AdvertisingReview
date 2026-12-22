import { z } from "zod";
import { menuModeSchema, profileKindSchema } from "@/lib/profile-schema";
import { userRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { json, notFound } from "@/server/http/response";
import { startPage } from "@/server/profiles/drafts";

/**
 * POST /api/me/onboarding {kind, menuMode?, presetId?} (first sign-in, sec doc 6b): sets the page type
 * and the first draft (the shared starter page for that type with the business name and the chosen
 * template; menuMode only matters for QR Menu, default "pages"). Only while no type is set.
 *   200 {draft, publishedAt, hasUnpublishedChanges, slug}
 *   400 {error}  preset not for this type
 *   409 {error}  a page type is already set (change it with /api/me/reset-kind first)
 */

const body = z.strictObject({
  kind: profileKindSchema,
  menuMode: menuModeSchema.optional(),
  presetId: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
});

export const POST = userRoute(async (req, _ctx, user) => {
  const input = await readJson(req, body);
  const result = await startPage(user.userId, input);
  if (result.kind === "not_found") return notFound();
  if (result.kind === "refused") return json({ error: result.error }, { status: result.status });
  return json(result.state);
});
