import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { BATCH_MAX, createBatch, listBatches } from "@/server/cards/batches";
import { readJson } from "@/server/http/request";
import { json } from "@/server/http/response";

/**
 * GET  /api/owner/batches            every batch with counts per card status and 3 preview ids
 * POST /api/owner/batches {name, count}  creates the batch and queues `batch.generate` → 202
 * Owner only (404 otherwise); POST is origin-checked, audited and needs a fresh authenticator code
 * (step-up), so the one-time print file can be downloaded straight after without asking again.
 */

export const GET = ownerRoute({}, async () => json({ batches: await listBatches() }));

const body = z.strictObject({
  name: z.string().trim().min(1).max(60),
  count: z.number().int().min(1).max(BATCH_MAX),
});

export const POST = ownerRoute({ stepUp: true }, async (req, _ctx, owner) => {
  const input = await readJson(req, body);
  const batch = await createBatch({ ownerId: owner.session.user.id, ip: owner.ip }, { name: input.name, size: input.count });
  return json(batch, { status: 202 });
});
