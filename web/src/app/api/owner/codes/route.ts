import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { CARD_GROUPS, CARD_STATUSES, listCodes } from "@/server/owner/codes";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/owner/codes?status=&group=&q=&batch=&limit=&offset=
 * → {codes: OwnerCodeRow[], total, counts: {all, generated, in_stock, ...}}
 * `group` is "active" or "inactive" (every other state);
 * `q` matches the QR id (any form), the batch number (B-0001), the batch name, business or person name;
 * `batch` (uuid) limits the list and the counts to one batch. Never returns a card code. Owner only.
 */

const query = z.strictObject({
  status: z.enum(CARD_STATUSES).optional(),
  group: z.enum(CARD_GROUPS).optional(),
  q: z.string().max(100).optional(),
  batch: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export const GET = ownerRoute({}, async (req) => {
  const q = readQuery(req, query);
  return json(await listCodes({ status: q.status, group: q.group, q: q.q, batchId: q.batch, limit: q.limit, offset: q.offset }));
});
