import { z } from "zod";
import { ownerRoute } from "@/server/auth/guard";
import { json } from "@/server/http/response";
import { businesses } from "@/server/owner/overview";
import { readQuery } from "@/server/owner/respond";

/**
 * GET /api/owner/businesses?q=&limit=&offset= : accounts with a published page (from the published
 * version only). → {businesses: [{profileId, userId, slug, kind, name, category, initials, background,
 * preset, template, links: [{id, kind, label}], publishedAt, accountStatus, card: {publicId, status} (the main card),
 * traffic30: {views, visitors}, cards: [{publicId, status, switchedOff}] (not replaced), health: string[]}]}
 */

const query = z.strictObject({
  q: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const GET = ownerRoute({}, async (req) => json(await businesses(readQuery(req, query))));
