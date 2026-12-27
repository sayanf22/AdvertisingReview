import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { reprintCard } from "@/server/owner/codes";
import { cardsFile } from "@/server/owner/files";
import { publicIdParam, refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/codes/{publicId}/reprint {copies} (step-up): More cards for this shop, Same card.
 * A ZIP with `copies` pages of this card's front (same QR, printed ID and NFC link) and a CSV. Only for
 * an active card of an approved shop. Nothing secret; built now, never stored. Limited per owner.
 */

const body = z.strictObject({ copies: z.number().int().min(1).max(LIMITS.ownerCards.maxPerAction) });

export const POST = ownerRoute<{ params: Promise<{ publicId: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const publicId = await publicIdParam(ctx.params);
  const input = await readJson(req, body);
  const result = await reprintCard({ ownerId: owner.session.user.id, ip: owner.ip }, publicId, input.copies);
  if (result.kind === "limited") return tooMany(result.retryAfter, "Too many card files in the last hour. Please try again later.");
  if (result.kind !== "ok") return refusal(result);
  return cardsFile(result.zip, result.filename);
});
