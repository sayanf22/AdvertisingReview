import { z } from "zod";
import { userRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { json, notFound } from "@/server/http/response";
import { resetKind } from "@/server/profiles/drafts";

/**
 * POST /api/me/reset-kind {confirm: true} (sec doc 6b "changing the type resets the draft; ask for
 * confirmation server-side too"): clears the page type and the draft; the published page stays live
 * until the next publish. → {draft: null, publishedAt, hasUnpublishedChanges, slug}
 */

const body = z.strictObject({ confirm: z.literal(true) });

export const POST = userRoute(async (req, _ctx, user) => {
  await readJson(req, body);
  const result = await resetKind(user.userId);
  if (result.kind !== "ok") return notFound();
  return json(result.state);
});
