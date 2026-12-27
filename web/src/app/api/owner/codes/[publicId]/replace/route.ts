import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { parsePublicId } from "@/server/cards/codes";
import { readJson } from "@/server/http/request";
import { badRequest, json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { replaceCard } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/replace {newPublicId, reason, keepOld} (step-up): replace a damaged
 * or lost card. The in-stock new card opens the same account's page and becomes its main card.
 * keepOld: true keeps the old card working too; false switches it off (switch on undoes it).
 * → {ok, old: {publicId, status: "active" | "suspended"}, new: {publicId, status: "active"}}
 */

const body = z.strictObject({ newPublicId: z.string().min(1).max(80), reason: z.string().trim().min(5).max(200), keepOld: z.boolean() });

export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const oldId = await publicIdParam(ctx.params);
  const input = await readJson(req, body);
  const newId = parsePublicId(input.newPublicId);
  if (!newId || newId === oldId) return badRequest("Enter the ID of the new card.");
  const result = await replaceCard({ ownerId: owner.session.user.id, ip: owner.ip }, oldId, newId, input.reason, input.keepOld);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, old: result.old, new: result.new });
});
