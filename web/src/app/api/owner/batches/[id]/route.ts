import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { getBatch } from "@/server/cards/batches";
import { json, notFound } from "@/server/http/response";

/** GET /api/owner/batches/{id}: counts, the first 8 public ids and the print file state. Owner only. */
export const GET = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (_req, ctx) => {
  const batch = await getBatch(await uuidParam(ctx.params));
  return batch ? json({ batch }) : notFound();
});
