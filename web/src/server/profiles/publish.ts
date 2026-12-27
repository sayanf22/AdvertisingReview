import { eq, sql } from "drizzle-orm";
import { mediaIds, parseProfile } from "@/lib/profile-schema";
import type { Profile } from "@/lib/types";
import { audit } from "../audit";
import { withUser } from "../db/context";
import { profiles, qrCodes, users } from "../db/schema";
import { FOREIGN_MEDIA, foreignMedia } from "../media/refs";
import { lockOwnProfile, TEXT } from "./drafts";

/**
 * POST /api/me/publish: copies the draft to the published version (plan section 11.1, verbatim):
 * in one transaction, lock the profile row, re-validate the draft with zod, check every media id in it
 * belongs to this user, check the account is approved and the QR is active (FEAT-001: at least one of
 * the account's cards), copy it to `published`,
 * set published_at, increment published_version and write the audit log. The route handler then
 * expires the cached /p/{slug} render and the /q and /t cache entry (src/server/next/revalidate.ts).
 *
 * Lock order: users (share, so a concurrent suspend waits or wins) → profiles. The card is only read.
 */

export const NOT_PUBLISHABLE = "This page can't be published right now. Please contact the shop.";

export type PublishResult =
  /** `publicId` is the main card; `publicIds` every card of the account (their scan cache entries are dropped). */
  | { kind: "ok"; profileId: string; slug: string; publicId: string; publicIds: string[]; publishedAt: string; publishedVersion: number }
  | { kind: "not_found" }
  | { kind: "refused"; status: 400 | 409; error: string };

export async function publishDraft(userId: string, ip: string): Promise<PublishResult> {
  return withUser(userId, async (tx): Promise<PublishResult> => {
    const [user] = await tx.select({ status: users.status }).from(users).where(eq(users.id, userId)).for("share");
    const row = await lockOwnProfile(tx, userId);
    if (!user || !row) return { kind: "not_found" };
    if (!row.draft) return { kind: "refused", status: 409, error: TEXT.noKind };

    const draft = parseProfile(row.draft);
    if (!draft || draft.kind !== row.kind) return { kind: "refused", status: 400, error: TEXT.invalid };
    if ((await foreignMedia(tx, userId, mediaIds(draft))).length) return { kind: "refused", status: 400, error: FOREIGN_MEDIA };

    // Every card of the account opens the page; it can go live while at least one of them is active.
    const cards = await tx.select({ id: qrCodes.id, status: qrCodes.status, publicId: qrCodes.publicId }).from(qrCodes).where(eq(qrCodes.accountId, userId));
    const card = cards.find((c) => c.id === row.qrId);
    if (user.status !== "approved" || !card || !cards.some((c) => c.status === "active")) {
      return { kind: "refused", status: 409, error: NOT_PUBLISHABLE };
    }

    const published: Profile = { ...draft, slug: row.slug };
    const [saved] = await tx
      .update(profiles)
      .set({ published, publishedAt: sql`now()`, publishedVersion: sql`${profiles.publishedVersion} + 1` })
      .where(eq(profiles.id, row.id))
      .returning({ publishedAt: profiles.publishedAt, publishedVersion: profiles.publishedVersion });
    await audit(tx, {
      actorId: userId,
      action: "profile.publish",
      target: `profile:${row.id}`,
      ip,
      meta: { version: saved!.publishedVersion, slug: row.slug, card: card.publicId },
    });
    return {
      kind: "ok",
      profileId: row.id,
      slug: row.slug,
      publicId: card.publicId,
      publicIds: cards.map((c) => c.publicId),
      publishedAt: saved!.publishedAt!.toISOString(),
      publishedVersion: saved!.publishedVersion,
    };
  });
}
