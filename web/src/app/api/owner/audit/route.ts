import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { auditEntries } from "@/server/owner/overview";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/owner/audit?limit=&before= (superadmin only, read-only, newest first; `before` = an entry id for the next page)
 * → {entries: [{id, at, action, target, meta, actor: {id, email, role} | null}]}
 */

const query = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().min(1).optional(),
});

export const GET = ownerRoute({ superadmin: true }, async (req) => json(await auditEntries(readQuery(req, query))));
