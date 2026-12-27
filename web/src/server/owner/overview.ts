import { and, asc, count, desc, eq, ilike, inArray, isNotNull, like, ne, or, sql, type SQL } from "drizzle-orm";
import { pageHealth } from "@/lib/page-health";
import type { Profile } from "@/lib/types";
import { trafficByUser } from "../analytics/platform";
import { listBatches } from "../cards/batches";
import { foldLegacySold } from "../cards/states";
import { withOwner } from "../db/context";
import { auditLog, profiles, qrCodes, users } from "../db/schema";
import { emailPauseInfo } from "../email/quota";
import { CARD_STATUSES } from "./codes";
import { likeEscape, phonePattern } from "./search";

/** Read-only owner screens: Overview, Businesses, the audit log. */

const RECENT = 4;
/** Days in the traffic numbers on Live pages. */
const LIVE_PAGE_DAYS = 30;

export async function overview() {
  const [data, batches] = await Promise.all([
    withOwner(async (tx) => {
      const [byStatus, [pendingCount], pending] = await Promise.all([
        tx.select({ status: qrCodes.status, n: count() }).from(qrCodes).groupBy(qrCodes.status),
        tx.select({ n: count() }).from(users).where(and(eq(users.role, "user"), eq(users.status, "pending"))),
        tx
          .select({ id: users.id, email: users.email, name: users.name, businessName: users.businessName, createdAt: users.createdAt })
          .from(users)
          .where(and(eq(users.role, "user"), eq(users.status, "pending")))
          .orderBy(asc(users.createdAt))
          .limit(RECENT),
      ]);
      const counts = Object.fromEntries(CARD_STATUSES.map((s) => [s, 0])) as Record<(typeof CARD_STATUSES)[number], number>;
      for (const r of byStatus) counts[r.status] = Number(r.n);
      foldLegacySold(counts);
      return { counts, pendingSignups: Number(pendingCount?.n ?? 0), pending };
    }),
    listBatches(RECENT),
  ]);
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
  return {
    cards: { total, byStatus: data.counts },
    pendingSignups: data.pendingSignups,
    pending: data.pending,
    recentBatches: batches,
    emailPause: await emailPauseInfo(),
  };
}

/**
 * Shopkeepers with a published page (owner view of the published version, never the draft).
 * `q` matches the page name or category, the account's email (its main ID), name, business name or
 * phone number.
 */
export async function businesses(opts: { q?: string; limit: number; offset: number }) {
  return withOwner(async (tx) => {
    const filters: SQL[] = [isNotNull(profiles.published)];
    const needle = opts.q?.trim();
    if (needle) {
      const pattern = likeEscape(needle);
      const phone = phonePattern(needle);
      filters.push(
        or(
          ilike(sql`${profiles.published}->>'name'`, pattern),
          ilike(sql`${profiles.published}->>'category'`, pattern),
          ilike(users.email, pattern),
          ilike(users.name, pattern),
          ilike(users.businessName, pattern),
          ...(phone ? [like(users.phone, phone)] : []),
        )!,
      );
    }
    const rows = await tx
      .select({
        profileId: profiles.id,
        userId: profiles.userId,
        slug: profiles.slug,
        kind: profiles.kind,
        published: profiles.published,
        publishedAt: profiles.publishedAt,
        ownerName: users.name,
        ownerEmail: users.email,
        accountStatus: users.status,
        publicId: qrCodes.publicId,
        cardStatus: qrCodes.status,
      })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .innerJoin(qrCodes, eq(qrCodes.id, profiles.qrId))
      .where(and(...filters))
      .orderBy(desc(profiles.publishedAt))
      .limit(opts.limit)
      .offset(opts.offset);
    const userIds = rows.map((r) => r.userId);
    const [traffic, cardRows] = await Promise.all([
      trafficByUser(tx, userIds, LIVE_PAGE_DAYS),
      userIds.length
        ? tx
            .select({ accountId: qrCodes.accountId, publicId: qrCodes.publicId, status: qrCodes.status, switchedOffAt: qrCodes.switchedOffAt })
            .from(qrCodes)
            .where(and(inArray(qrCodes.accountId, userIds), ne(qrCodes.status, "retired")))
            .orderBy(asc(qrCodes.createdAt))
        : Promise.resolve([]),
    ]);
    return {
      businesses: rows.map((r) => {
        const p = (r.published ?? {}) as Partial<Profile>;
        return {
          profileId: r.profileId,
          userId: r.userId,
          slug: r.slug,
          kind: r.kind,
          name: p.name ?? "",
          category: p.category ?? "",
          initials: p.initials ?? "",
          background: p.style?.background ?? null,
          preset: p.preset ?? null,
          template: p.template ?? null,
          links: (p.links ?? []).map((l) => ({ id: l.id, kind: l.kind, label: l.label })),
          publishedAt: r.publishedAt,
          owner: { name: r.ownerName, email: r.ownerEmail },
          accountStatus: r.accountStatus,
          card: { publicId: r.publicId, status: r.cardStatus },
          /** Views (QR + NFC + shared link) and visitors (once per day, added up) over the last 30 shop days. */
          traffic30: traffic.get(r.userId) ?? { views: 0, visitors: 0 },
          /** Every card of the account that isn't replaced for good. */
          cards: cardRows.filter((c) => c.accountId === r.userId).map((c) => ({ publicId: c.publicId, status: c.status, switchedOff: c.switchedOffAt !== null })),
          health: r.published ? pageHealth(r.published) : [],
        };
      }),
    };
  });
}

export async function auditEntries(opts: { limit: number; before?: number }) {
  return withOwner(async (tx) => {
    const rows = await tx
      .select({
        id: auditLog.id,
        at: auditLog.createdAt,
        action: auditLog.action,
        target: auditLog.target,
        meta: auditLog.meta,
        actorId: auditLog.actorId,
        actorEmail: users.email,
        actorRole: users.role,
      })
      .from(auditLog)
      .leftJoin(users, eq(users.id, auditLog.actorId))
      .where(opts.before ? sql`${auditLog.id} < ${opts.before}` : undefined)
      .orderBy(desc(auditLog.id))
      .limit(opts.limit);
    return {
      entries: rows.map((r) => ({
        id: r.id,
        at: r.at,
        action: r.action,
        target: r.target,
        meta: r.meta,
        actor: r.actorId ? { id: r.actorId, email: r.actorEmail ?? null, role: r.actorRole ?? null } : null,
      })),
    };
  });
}
