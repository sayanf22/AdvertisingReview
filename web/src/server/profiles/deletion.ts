import { and, desc, eq } from "drizzle-orm";
import { audit } from "../audit";
import { withUser } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { deletionRequests } from "../db/schema";
import { LIMITS } from "../limits";
import { alertOwners } from "../owners";
import { limiter } from "../ratelimit";

/**
 * A shop asks for its account and data to be deleted (DPDP Act s. 12(3); withdrawing consent works the
 * same way, s. 6(4)). POST /api/me/deletion-request records one open request per account (a second
 * call returns the same request), writes the audit log and emails the owner, who erases the account
 * from its details page (src/server/owner/erase.ts). Runs as the signed-in user: Row-Level Security
 * shows and accepts only the user's own rows (drizzle/0009).
 */

export type DeletionState = { open: boolean; createdAt: Date | null };

const perUserDay = () => limiter("deletion_request_1d", LIMITS.deletionRequest.perUserDay);

/** The open request of this account, if there is one. */
export function deletionState(userId: string): Promise<DeletionState> {
  return withUser(userId, async (tx) => {
    const [open] = await tx
      .select({ createdAt: deletionRequests.createdAt })
      .from(deletionRequests)
      .where(and(eq(deletionRequests.userId, userId), eq(deletionRequests.status, "open")))
      .orderBy(desc(deletionRequests.createdAt))
      .limit(1);
    return open ? { open: true, createdAt: open.createdAt } : { open: false, createdAt: null };
  });
}

export type DeletionResult = { kind: "limited"; retryAfter: number } | { kind: "ok"; state: DeletionState };

export async function requestDeletion(userId: string, reason: string | null, ip: string): Promise<DeletionResult> {
  const limited = await perUserDay().consume(userId);
  if (!limited.allowed) return { kind: "limited", retryAfter: limited.retryAfter };

  const note = reason?.trim() || null;
  let created = false;
  try {
    created = await withUser(userId, async (tx) => {
      const [open] = await tx
        .select({ id: deletionRequests.id })
        .from(deletionRequests)
        .where(and(eq(deletionRequests.userId, userId), eq(deletionRequests.status, "open")));
      if (open) return false;
      const [row] = await tx.insert(deletionRequests).values({ userId, reason: note }).returning({ id: deletionRequests.id });
      // The note can hold personal details, so it stays in the request row (erased with the account), not in the log.
      await audit(tx, { actorId: userId, action: "account.deletion_request", target: `user:${userId}`, ip, meta: { request: row!.id } });
      return true;
    });
  } catch (error) {
    // Two requests at the same moment: the unique index let one in, and this one returns it.
    if (!isUniqueViolation(error, "deletion_requests_one_open")) throw error;
  }
  // No personal data in the owner's email: it only says there is a request to handle in the console.
  if (created) alertOwners("owner_deletion_request", {});
  return { kind: "ok", state: await deletionState(userId) };
}
