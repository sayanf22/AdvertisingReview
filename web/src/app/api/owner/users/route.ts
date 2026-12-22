import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { readQuery } from "@/server/owner/respond";
import { listUsers, USER_STATUSES } from "@/server/owner/users";

/**
 * GET /api/owner/users?status=pending|approved|suspended|rejected&q=&limit=&offset=
 * → {users: OwnerUserRow[], total, counts: {pending, approved, suspended, rejected}}
 * Each row carries the review signals of plan section 4 step 4 (card, batch, sale, seller, sign-up
 * N of 3, device, time between sale and sign-up, approval code emailed but not entered). Owner only.
 */

const query = z.strictObject({
  status: z.enum(USER_STATUSES).optional(),
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const GET = ownerRoute({}, async (req) => json(await listUsers(readQuery(req, query))));
