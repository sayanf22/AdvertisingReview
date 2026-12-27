import { z } from "zod";
import { userRoute } from "@/server/auth/guard";
import { readJson } from "@/server/http/request";
import { json, tooMany } from "@/server/http/response";
import { deletionState, requestDeletion } from "@/server/profiles/deletion";

/**
 * The shop's request to delete its account and data (FEAT-004, DPDP Act s. 12(3)).
 *
 *   GET  → {open, createdAt}   whether a request is waiting for the owner
 *   POST {reason?} → {open: true, createdAt}   records the request (a second call returns the same one),
 *        emails the owner; 429 {error, retryAfter} after 3 calls a day
 *
 * Activated user session only (401 otherwise), same-origin on POST. The account comes from the session.
 */
const body = z.strictObject({ reason: z.string().max(500).optional() });

const shape = (s: { open: boolean; createdAt: Date | null }) => ({ open: s.open, createdAt: s.createdAt?.toISOString() ?? null });

export const GET = userRoute(async (_req, _ctx, user) => json(shape(await deletionState(user.userId))));

export const POST = userRoute(async (req, _ctx, user) => {
  const input = await readJson(req, body);
  const result = await requestDeletion(user.userId, input.reason ?? null, user.ip);
  if (result.kind === "limited") return tooMany(result.retryAfter);
  return json(shape(result.state));
});
