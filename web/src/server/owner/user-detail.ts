import { and, desc, eq, gt, inArray, or, sql, type SQL } from "drizzle-orm";
import { pageHealth, type PageIssue } from "@/lib/page-health";
import { deviceLabel } from "../auth/device";
import { batchCode } from "../cards/codes";
import { withOwner } from "../db/context";
import { auditLog, batches, claims, profiles, qrCodes, sessions, users } from "../db/schema";
import { cardStats } from "./codes";
import { withSignals, type OwnerUserRow } from "./users";

/**
 * One shop for the owner (GET /api/owner/users/{id}, the console's shop details page): the account as
 * Users shows it, every card of the account with its own numbers, the page's state, sign-in activity
 * and the account's history from the audit log.
 *
 * Kept out on purpose: IP addresses (sessions keep one, the audit log an HMAC of it), session tokens,
 * audit `meta`, approval codes and passwords. Devices are shown as "Chrome on Android" only.
 */

export type DetailCard = {
  publicId: string;
  /** Legacy `sold` cards are reported as `in_stock`. */
  status: string;
  switchedOff: boolean;
  batch: { id: string; code: string; name: string };
  createdAt: Date;
  soldAt: Date | null;
  /** QR scans + NFC taps and visitors (counted once per day) over the last 30 shop days. */
  stats30: { scans: number; visitors: number };
};

export type TimelineEntry = { at: Date; action: string; by: "owner" | "shop" | "system" };

export type UserDetail = {
  account: OwnerUserRow;
  cards: DetailCard[];
  page: {
    slug: string;
    kind: string | null;
    publishedAt: Date | null;
    publishedVersion: number;
    /** Saved in the editor after the last publish (or saved and never published). */
    hasUnpublishedChanges: boolean;
    /** Published, the account approved and at least one card on: /p/{slug} shows the page. */
    live: boolean;
    health: PageIssue[];
  } | null;
  signIns: {
    lastSignInAt: Date | null;
    sessions: { device: string; createdAt: Date; lastSeenAt: Date; expiresAt: Date }[];
  };
  timeline: TimelineEntry[];
};

const TIMELINE = 50;
const SESSIONS = 10;
/** Active cards first, then switched off or paused, then waiting ones, replaced ones last. */
const RANK: Record<string, number> = { active: 0, suspended: 1, approved: 2, claim_pending: 2, held: 3, in_stock: 3, sold: 3, generated: 3, retired: 4 };

export function userDetail(userId: string, now = new Date()): Promise<UserDetail | null> {
  return withOwner(async (tx) => {
    const [user] = await tx.select().from(users).where(and(eq(users.id, userId), eq(users.role, "user")));
    if (!user) return null;
    const [account] = await withSignals(tx, [user]);

    // Every card bound to the account, and the sign-up's card while it isn't bound yet.
    const bound = await tx.select().from(qrCodes).where(eq(qrCodes.accountId, user.id));
    const [claim] = await tx.select({ qrId: claims.qrId }).from(claims).where(eq(claims.userId, user.id)).orderBy(desc(claims.createdAt)).limit(1);
    const extra = claim && !bound.some((c) => c.id === claim.qrId) ? await tx.select().from(qrCodes).where(eq(qrCodes.id, claim.qrId)) : [];
    const cardRows = [...bound, ...extra];
    const batchRows = cardRows.length ? await tx.select().from(batches).where(inArray(batches.id, [...new Set(cardRows.map((c) => c.batchId))])) : [];
    const batchOf = new Map(batchRows.map((b) => [b.id, b]));
    const stats = await cardStats(
      tx,
      cardRows.map((c) => c.id),
      now,
    );
    const cards: DetailCard[] = cardRows
      .map((c) => {
        const b = batchOf.get(c.batchId)!;
        return {
          publicId: c.publicId,
          status: c.status === "sold" ? "in_stock" : c.status,
          switchedOff: c.switchedOffAt !== null,
          batch: { id: b.id, code: batchCode(b.seq), name: b.name },
          createdAt: c.createdAt,
          soldAt: c.soldAt,
          stats30: stats.get(c.id) ?? { scans: 0, visitors: 0 },
        };
      })
      .sort((a, b) => (RANK[a.status] ?? 3) - (RANK[b.status] ?? 3) || b.createdAt.getTime() - a.createdAt.getTime());

    // The published page for its health checks; of the draft only whether there is one.
    const [profile] = await tx
      .select({
        id: profiles.id,
        slug: profiles.slug,
        kind: profiles.kind,
        publishedAt: profiles.publishedAt,
        publishedVersion: profiles.publishedVersion,
        draftUpdatedAt: profiles.draftUpdatedAt,
        published: profiles.published,
        hasDraft: sql<boolean>`${profiles.draft} is not null`,
      })
      .from(profiles)
      .where(eq(profiles.userId, user.id));
    const cardOn = bound.some((c) => c.status === "active");
    const page = profile
      ? {
          slug: profile.slug,
          kind: profile.kind,
          publishedAt: profile.publishedAt,
          publishedVersion: profile.publishedVersion,
          hasUnpublishedChanges: profile.published
            ? !!profile.draftUpdatedAt && !!profile.publishedAt && profile.draftUpdatedAt > profile.publishedAt
            : profile.hasDraft && !!profile.draftUpdatedAt,
          live: !!profile.published && user.status === "approved" && cardOn,
          health: profile.published ? pageHealth(profile.published) : [],
        }
      : null;

    const [lastAudit] = await tx
      .select({ at: auditLog.createdAt })
      .from(auditLog)
      .where(and(eq(auditLog.action, "user.sign_in"), eq(auditLog.target, `user:${user.id}`)))
      .orderBy(desc(auditLog.id))
      .limit(1);
    // Never ip_address or the token: device, start, last use and end only.
    const sessionRows = await tx
      .select({ userAgent: sessions.userAgent, createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.userId, user.id), gt(sessions.expiresAt, now)))
      .orderBy(desc(sessions.lastSeenAt))
      .limit(SESSIONS);
    const [newestSession] = await tx
      .select({ at: sessions.createdAt })
      .from(sessions)
      .where(eq(sessions.userId, user.id))
      .orderBy(desc(sessions.createdAt))
      .limit(1);
    const times = [lastAudit?.at, newestSession?.at].filter((d): d is Date => !!d);
    const lastSignInAt = times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null;

    // The account's history: rows about the account, its cards or its page, and what the shop did itself.
    const targets = [`user:${user.id}`, ...cardRows.map((c) => `qr:${c.publicId}`), ...(profile ? [`profile:${profile.id}`] : [])];
    const about: SQL[] = [inArray(auditLog.target, targets), eq(auditLog.actorId, user.id)];
    const rows = await tx
      .select({ at: auditLog.createdAt, action: auditLog.action, actorId: auditLog.actorId, actorRole: users.role })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(or(...about))
      .orderBy(desc(auditLog.id))
      .limit(TIMELINE);
    const timeline: TimelineEntry[] = rows.map((r) => ({
      at: r.at,
      action: r.action,
      by: r.actorId === user.id ? "shop" : r.actorRole === "owner" || r.actorRole === "staff" ? "owner" : "system",
    }));

    return {
      account: account!,
      cards,
      page,
      signIns: {
        lastSignInAt,
        sessions: sessionRows.map((s) => ({ device: deviceLabel(s.userAgent), createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt })),
      },
      timeline,
    };
  });
}
