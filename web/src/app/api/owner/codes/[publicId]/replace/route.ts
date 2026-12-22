import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { parsePublicId } from "@/server/cards/codes";
import { readJson } from "@/server/http/request";
import { badRequest, json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { replaceCard } from "@/server/owner/codes";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/replace {newPublicId, reason} (step-up): replace a damaged card.
 * The old card is retired for good; the in-stock new card opens the same account's page.
 * → {ok, old: {publicId, status: "retired"}, new: {publicId, status: "active"}}
 */

const body = z.strictObject({ newPublicId: z.string().min(1).max(80), reason: z.string().trim().min(5).max(200) });

export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const oldId = await publicIdParam(ctx.params);
  const input = await readJson(req, body);
  const newId = parsePublicId(input.newPublicId);
  if (!newId || newId === oldId) return badRequest("Enter the ID of the new card.");
  const result = await replaceCard({ ownerId: owner.session.user.id, ip: owner.ip }, oldId, newId, input.reason);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: [result.old.publicId, result.new.publicId], profileId: result.profileId });
  return json({ ok: true, old: result.old, new: result.new });
});
