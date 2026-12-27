import { ownerRoute, uuidParam } from "@/server/auth/guard";
import { json, notFound } from "@/server/http/response";
import { userDetail } from "@/server/owner/user-detail";

/**
 * GET /api/owner/users/{id}: one shop for the console's details page → {account: OwnerUserRow,
 * cards: [{publicId, status, switchedOff, batch, createdAt, soldAt, stats30: {scans, visitors}}],
 * page: {slug, kind, publishedAt, publishedVersion, hasUnpublishedChanges, live, health} | null,
 * signIns: {lastSignInAt, sessions: [{device, createdAt, lastSeenAt, expiresAt}]},
 * timeline: [{at, action, by: "owner" | "shop" | "system"}]}. No IP address, token or audit meta in it.
 * 404 for unknown ids, accounts that aren't shops, and everyone but an owner.
 */
export const GET = ownerRoute<{ params: Promise<{ id: string }> }>({}, async (_req, ctx) => {
  const userId = await uuidParam(ctx.params);
  const detail = await userDetail(userId);
  return detail ? json(detail) : notFound();
});
