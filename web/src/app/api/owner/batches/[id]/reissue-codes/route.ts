import { ownerRoute, readNoFields, uuidParam } from "@/server/auth/guard";
import { reissueCodes } from "@/server/cards/batches";
import { json, notFound } from "@/server/http/response";

/**
 * POST /api/owner/batches/{id}/reissue-codes (step-up): new card codes for the batch's cards that are
 * not sold yet (generated, in stock), and a new one-time print file. The old codes and any old print
 * file stop working. 202 while the worker builds the file.
 */
export const POST = ownerRoute<{ params: Promise<{ id: string }> }>({ stepUp: true }, async (req, ctx, owner) => {
  const batchId = await uuidParam(ctx.params);
  await readNoFields(req);
  const result = await reissueCodes({ ownerId: owner.session.user.id, ip: owner.ip }, batchId);
  switch (result.kind) {
    case "not_found":
      return notFound();
    case "busy":
      return json({ error: "This batch is still being generated. Try again in a minute." }, { status: 409 });
    case "nothing":
      return json({ error: "Every card in this batch is already sold, so there are no codes to re-issue." }, { status: 409 });
    case "ok":
      return json({ ok: true, status: "generating", cards: result.cards }, { status: 202 });
  }
});
