import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { stockBatch } from "@/server/cards/batches";
import { json } from "@/server/http/response";
import { refusal } from "@/server/owner/respond";

/**
 * POST /api/owner/batches/{id}/stock: the printed cards have arrived. Every card of the batch that is
 * still waiting goes In stock; only In stock cards can be set up (scan → sign-up request → owner
 * approval). Allowed once the print file has been downloaded. → {ok, cards}
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (req, ctx, owner) => {
  const batchId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await stockBatch({ ownerId: owner.session.user.id, ip: owner.ip }, batchId);
  return result.kind === "ok" ? json({ ok: true, cards: result.cards }) : refusal(result);
});
