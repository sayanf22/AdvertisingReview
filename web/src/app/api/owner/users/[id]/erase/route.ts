import { z } from "zod";
import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/response";
import { refreshCardAndPage } from "@/server/next/revalidate";
import { eraseUser } from "@/server/owner/erase";
import { refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/users/{id}/erase {confirm: "ERASE"} (step-up; FEAT-004): erases a shop that asked to be
 * deleted. Its cards are retired for good, its page, images, events, sign-up and sign-in data are
 * deleted and the account row is anonymised (src/server/owner/erase.ts). → {ok, cards: [publicId]}
 *
 *   404  not a shop account (or not the owner)
 *   409  {error} the account has no open deletion request
 */
const body = z.strictObject({ confirm: z.literal("ERASE") });

export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const userId = await uuidParam(ctx.params);
  await readJson(req, body);
  const result = await eraseUser({ ownerId: owner.session.user.id, ip: owner.ip }, userId);
  if (result.kind !== "ok") return refusal(result);
  refreshCardAndPage({ publicIds: result.publicIds, profileId: result.profileId, slug: result.slug });
  return json({ ok: true, cards: result.publicIds });
});
