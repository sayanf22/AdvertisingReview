import { and, eq, sql } from "drizzle-orm";
import { audit } from "../audit";
import { accountCards } from "../cards/account-cards";
import { assertMove } from "../cards/states";
import { withOwner } from "../db/context";
import {
  accounts,
  alertEvents,
  approvalCodes,
  batches,
  claims,
  dailyStats,
  deletionRequests,
  emailSuppressions,
  linkEvents,
  media,
  pageReviews,
  pendingVerifications,
  profiles,
  qrCodes,
  scanEvents,
  sessions,
  users,
  verifications,
} from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { log } from "../log";
import { removeMediaEverywhere } from "../media/store";
import { retireSlug } from "../profiles/slug";
import { lockUser, type Actor } from "./users";

/**
 * "Erase account and data" (FEAT-004, DPDP Act s. 12(3) and s. 8(7)): the owner, after step-up, erases
 * a shop that asked for it (an open deletion request; POST /api/owner/users/{id}/erase).
 *
 * In one transaction, locking users → deletion_requests → approval_codes → claims → qr_codes:
 * - every card of the account is retired for good (a retired card never opens a page again; the
 *   binding trigger keeps it on this account, so it can't be given to anyone else);
 * - deleted: scan, click and alert events, star ratings and feedback, daily totals, uploaded images (rows, then files after the
 *   commit), the page, sign-up requests, the approval code, the pending verification, the password,
 *   sessions, reset links and the email's bounce record;
 * - the users row stays (cards and the audit log refer to it) but is anonymised: name "Erased account",
 *   email erased-{id}@erased.invalid, no phone, business name, image or page type, status rejected,
 *   erased_at set. Batches made for this shop lose the business name.
 * - the page address stays reserved (a keyed hash in retired_slugs), so no other shop ever gets it.
 * Image files go from the media store and from the other store (the disk folder after the switch to R2,
 * the bucket after a rollback; removeMediaEverywhere).
 * Kept: the insert-only audit log (security record), and backups until they expire (the encrypted
 * nightly files and, with MEDIA_STORAGE=r2, the image copies in the off-server bucket; RUNBOOK 13, 19).
 */

export const ERASED_NAME = "Erased account";
export const erasedEmail = (userId: string) => `erased-${userId}@erased.invalid`;

const TEXT = {
  noRequest: "This account hasn't asked to be deleted.",
} as const;

export type EraseResult =
  | { kind: "not_found" }
  | { kind: "state"; error: string }
  | { kind: "ok"; publicIds: string[]; profileId: string | null; slug: string | null };

export async function eraseUser(actor: Actor, userId: string): Promise<EraseResult> {
  const done = await withOwner(async (tx): Promise<{ result: EraseResult; erased?: { email: string; images: string[] } }> => {
    const user = await lockUser(tx, userId);
    if (!user) return { result: { kind: "not_found" } };
    const [request] = await tx
      .select({ id: deletionRequests.id })
      .from(deletionRequests)
      .where(and(eq(deletionRequests.userId, user.id), eq(deletionRequests.status, "open")))
      .for("update");
    if (!request || user.erasedAt) return { result: { kind: "state", error: TEXT.noRequest } };
    await tx.select({ id: approvalCodes.id }).from(approvalCodes).where(eq(approvalCodes.userId, user.id)).for("update");
    await tx.select({ id: claims.id }).from(claims).where(eq(claims.userId, user.id)).for("update");

    const cards = await accountCards(tx, user.id, { lock: true });
    const retired: string[] = [];
    for (const card of cards) {
      if (card.status === "retired") continue;
      assertMove(card.status, "retired");
      await tx.update(qrCodes).set({ status: "retired", switchedOffAt: null, claimId: null }).where(eq(qrCodes.id, card.id));
      retired.push(card.publicId);
    }

    const [profile] = await tx.select({ id: profiles.id, slug: profiles.slug }).from(profiles).where(eq(profiles.userId, user.id));
    // Events and totals first: they point at the page.
    await tx.delete(scanEvents).where(eq(scanEvents.userId, user.id));
    await tx.delete(linkEvents).where(eq(linkEvents.userId, user.id));
    await tx.delete(alertEvents).where(eq(alertEvents.userId, user.id));
    await tx.delete(pageReviews).where(eq(pageReviews.userId, user.id));
    await tx.delete(dailyStats).where(eq(dailyStats.userId, user.id));
    const images = await tx.delete(media).where(eq(media.userId, user.id)).returning({ id: media.id });
    await tx.delete(profiles).where(eq(profiles.userId, user.id));
    // Old shared or indexed links must never open another shop's page.
    if (profile) await retireSlug(tx, profile.slug);
    await tx.delete(claims).where(eq(claims.userId, user.id));
    await tx.delete(approvalCodes).where(eq(approvalCodes.userId, user.id));
    await tx.delete(pendingVerifications).where(eq(pendingVerifications.userId, user.id));
    await tx.delete(accounts).where(eq(accounts.userId, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    // Better Auth keeps password reset links with the user id as the value.
    await tx.delete(verifications).where(eq(verifications.value, user.id));
    await tx.delete(emailSuppressions).where(eq(emailSuppressions.email, user.email));
    await tx.update(batches).set({ name: "Cards for an erased account" }).where(eq(batches.issuedFor, user.id));

    await tx
      .update(users)
      .set({
        name: ERASED_NAME,
        email: erasedEmail(user.id),
        phone: null,
        businessName: null,
        image: null,
        kind: null,
        status: "rejected",
        erasedAt: sql`now()`,
      })
      .where(eq(users.id, user.id));
    await tx
      .update(deletionRequests)
      .set({ status: "done", reason: null, handledAt: sql`now()`, handledBy: actor.ownerId })
      .where(eq(deletionRequests.id, request.id));
    await audit(tx, { actorId: actor.ownerId, action: "user.erase", target: `user:${user.id}`, ip: actor.ip, meta: { cards: retired, request: request.id } });
    return {
      result: { kind: "ok", publicIds: cards.map((c) => c.publicId), profileId: profile?.id ?? null, slug: profile?.slug ?? null },
      erased: { email: user.email, images: images.map((m) => m.id) },
    };
  });

  if (done.erased) {
    for (const id of done.erased.images) {
      await removeMediaEverywhere(id).catch((error: unknown) => log.warn("could not delete an erased image", { error }));
    }
    // To the old address, which only the person who asked knows now. No personal data in the email.
    sendEmailLater("account_erased", done.erased.email, {});
  }
  return done.result;
}
