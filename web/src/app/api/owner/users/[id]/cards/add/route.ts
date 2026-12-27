import { z } from "zod";
import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { parsePublicId } from "@/server/cards/codes";
import { readJson } from "@/server/http/request";
import { badRequest, json, tooMany } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { addStockCard } from "@/server/owner/codes";
import { refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/users/{id}/cards/add {publicId} (step-up): a card in stock becomes another active
 * card of this approved shop and opens its page. → {ok, card: {publicId, status: "active"}}
 */

const body = z.strictObject({ publicId: z.string().min(1).max(80) });

export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  const input = await readJson(req, body);
  const publicId = parsePublicId(input.publicId);
  if (!publicId) return badRequest("Enter the ID of the card.");
  const result = await addStockCard({ ownerId: owner.session.user.id, ip: owner.ip }, userId, publicId);
  if (result.kind === "limited") return tooMany(result.retryAfter, "Too many card changes in the last hour. Please try again later.");
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, card: result.card });
});
