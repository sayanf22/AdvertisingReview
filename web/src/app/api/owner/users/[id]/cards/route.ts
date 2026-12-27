import { z } from "zod";
import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { tooMany } from "@/server/http/response";
import { LIMITS } from "@/server/limits";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { issueCardsForAccount } from "@/server/owner/codes";
import { cardsFile } from "@/server/owner/files";
import { refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/users/{id}/cards {count} (step-up): More cards for this shop, New card. `count` new
 * cards bound straight to this approved shop, active and opening its page, and a ZIP with their fronts
 * and a CSV (nothing secret; built now, never stored). Limited per owner.
 */

const body = z.strictObject({ count: z.number().int().min(1).max(LIMITS.ownerCards.maxPerAction) });

export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  const input = await readJson(req, body);
  const result = await issueCardsForAccount({ ownerId: owner.session.user.id, ip: owner.ip }, userId, input.count);
  if (result.kind === "limited") return tooMany(result.retryAfter, "Too many card files in the last hour. Please try again later.");
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return cardsFile(result.zip, result.filename);
});
