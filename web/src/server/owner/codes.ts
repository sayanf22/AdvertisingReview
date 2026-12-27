import { and, count, desc, eq, ilike, inArray, like, ne, or, sql, type SQL } from "drizzle-orm";
import { displayName, normalizeCode } from "@/lib/codes";
import { audit } from "../audit";
import { batchCode } from "../cards/codes";
import { RESET_COUNTERS } from "../cards/counters";
import { lockCard } from "../cards/lock";
import { assertMove, assertReplacementTarget, foldLegacySold, isReadyForSetup, READY_FOR_SETUP, type CardStatus } from "../cards/states";
import { withOwner, type Tx } from "../db/context";
import { batches, claims, profiles, qrCodes, users } from "../db/schema";
import { likeEscape, phonePattern } from "./search";

/**
 * Owner console, Codes (plan sections 2, 5, 7): every card across batches, deactivating and releasing
 * cards, and "replace damaged card", the only way an account's card can change. Cards have no card
 * code (FEAT-0); a card is named after its business, or the person for a personal page, and shows the
 * account's email, its main ID.
 */

export const CARD_STATUSES = [
  "generated",
  "in_stock",
  "sold",
  "claim_pending",
  "approved",
  "active",
  "held",
  "suspended",
  "retired",
] as const satisfies readonly CardStatus[];

export type Actor = { ownerId: string; ip: string };

export type OwnerCodeRow = {
  publicId: string;
  /** Legacy `sold` cards are reported as `in_stock`. */
  status: CardStatus;
  batch: { id: string; code: string; name: string };
  createdAt: Date;
  signupsUsed: number;
  account: { id: string; businessName: string | null; email: string } | null;
  /** Business, or the person for a personal page, behind a set-up or waiting card; null for blank cards. */
  title: string | null;
  /** The account's email (or the waiting sign-up's): its main ID. Null for blank cards. */
  email: string | null;
  slug: string | null;
};
export const CARD_GROUPS = ["active", "inactive"] as const;
export type CardGroup = (typeof CARD_GROUPS)[number];
/** "Not active" lists the cards that need the owner first. */
const INACTIVE_ORDER = sql`case ${qrCodes.status} when 'claim_pending' then 0 when 'approved' then 1 when 'held' then 2 when 'suspended' then 3 when 'sold' then 4 when 'in_stock' then 4 when 'generated' then 5 else 6 end`;

export async function listCodes(opts: { status?: CardStatus; group?: CardGroup; q?: string; batchId?: string; limit: number; offset: number }) {
  return withOwner(async (tx) => {
    const scope: SQL[] = [];
    if (opts.batchId) scope.push(eq(qrCodes.batchId, opts.batchId));
    const filters = [...scope];
    if (opts.status) filters.push(isReadyForSetup(opts.status) ? inArray(qrCodes.status, [...READY_FOR_SETUP]) : eq(qrCodes.status, opts.status));
    if (opts.group) filters.push(opts.group === "active" ? eq(qrCodes.status, "active") : ne(qrCodes.status, "active"));
    // A sign-up that is still waiting has no account on the card yet: take the details from the sign-up.
    const waiting = sql`${qrCodes.status} in ('claim_pending', 'approved')`;
    const pendingName = sql<string | null>`case when ${waiting} then coalesce(nullif(${claims.business}, ''), ${claims.name}) end`;
    const pendingEmail = sql<string | null>`case when ${waiting} then ${claims.email}::text end`;
    const needle = opts.q?.trim();
    if (needle) {
      const pattern = likeEscape(needle);
      const alternatives: SQL[] = [
        ilike(users.businessName, pattern),
        ilike(users.name, pattern),
        ilike(users.email, pattern),
        ilike(claims.business, pattern),
        ilike(claims.name, pattern),
        ilike(claims.email, pattern),
        ilike(batches.name, pattern),
      ];
      const phone = phonePattern(needle);
      if (phone) alternatives.push(like(users.phone, phone), like(claims.phone, phone));
      const id = normalizeCode(needle.replace(/^AR-?/i, ""));
      if (id.length >= 2 && !needle.includes("@")) alternatives.push(like(qrCodes.publicId, `%${id}%`));
      const batchNumber = /^B-?0*(\d{1,9})$/i.exec(needle);
      if (batchNumber) alternatives.push(eq(batches.seq, Number(batchNumber[1])));
      filters.push(or(...alternatives)!);
    }
    const where = filters.length ? and(...filters) : undefined;
    const base = () =>
      tx
        .select({
          publicId: qrCodes.publicId,
          status: qrCodes.status,
          batchId: batches.id,
          seq: batches.seq,
          batchName: batches.name,
          createdAt: qrCodes.createdAt,
          signupsUsed: qrCodes.signupsUsed,
          accountId: users.id,
          businessName: users.businessName,
          accountName: users.name,
          kind: users.kind,
          email: users.email,
          pendingName,
          pendingEmail,
          slug: profiles.slug,
        })
        .from(qrCodes)
        .innerJoin(batches, eq(batches.id, qrCodes.batchId))
        .leftJoin(users, eq(users.id, qrCodes.accountId))
        .leftJoin(claims, eq(claims.id, qrCodes.claimId))
        .leftJoin(profiles, eq(profiles.qrId, qrCodes.id));
    // The "Not active" list starts with the cards that need the owner.
    const order = opts.group === "inactive" ? [INACTIVE_ORDER, desc(batches.seq), qrCodes.publicId] : [desc(batches.seq), qrCodes.publicId];

    const [rows, [total], countRows] = await Promise.all([
      base().where(where).orderBy(...order).limit(opts.limit).offset(opts.offset),
      tx
        .select({ n: count() })
        .from(qrCodes)
        .innerJoin(batches, eq(batches.id, qrCodes.batchId))
        .leftJoin(users, eq(users.id, qrCodes.accountId))
        .leftJoin(claims, eq(claims.id, qrCodes.claimId))
        .where(where),
      tx
        .select({ status: qrCodes.status, n: count() })
        .from(qrCodes)
        .where(scope.length ? and(...scope) : undefined)
        .groupBy(qrCodes.status),
    ]);
    const counts = Object.fromEntries(CARD_STATUSES.map((s) => [s, 0])) as Record<CardStatus, number>;
    for (const r of countRows) counts[r.status] = Number(r.n);
    foldLegacySold(counts);
    const all = Object.values(counts).reduce((a, b) => a + b, 0);
    return {
      codes: rows.map(
        (r): OwnerCodeRow => ({
          publicId: r.publicId,
          status: r.status === "sold" ? "in_stock" : r.status,
          batch: { id: r.batchId, code: batchCode(r.seq), name: r.batchName },
          createdAt: r.createdAt,
          signupsUsed: r.signupsUsed,
          account: r.accountId ? { id: r.accountId, businessName: r.businessName, email: r.email! } : null,
          title: r.accountId ? displayName({ kind: r.kind, name: r.accountName!, businessName: r.businessName }) : r.pendingName,
          email: r.accountId ? r.email : r.pendingEmail,
          slug: r.slug,
        }),
      ),
      total: Number(total?.n ?? 0),
      counts: { all, ...counts },
    };
  });
}

type Fail = { kind: "not_found" } | { kind: "state"; error: string };

/**
 * Deactivate a card in stock (lost, stolen, damaged): On hold, so it can't be set up until the owner
 * activates it. Cards with an account are suspended instead (users.ts).
 */
export function deactivateCard(actor: Actor, publicId: string): Promise<Fail | { kind: "ok"; card: { publicId: string; status: "held" } }> {
  return withOwner(async (tx) => {
    const card = await lockCard(tx, publicId);
    if (!card) return { kind: "not_found" } as const;
    if (!isReadyForSetup(card.status)) return { kind: "state", error: "Only a card in stock can be deactivated here." } as const;
    assertMove(card.status, "held");
    await tx.update(qrCodes).set({ status: "held", lockedUntil: null }).where(eq(qrCodes.id, card.id));
    await audit(tx, { actorId: actor.ownerId, action: "card.deactivate", target: `qr:${card.publicId}`, ip: actor.ip, meta: { from: card.status } });
    return { kind: "ok", card: { publicId: card.publicId, status: "held" } } as const;
  });
}
/** Release a held card after checking it: back In stock, every counter at zero. */
export function releaseCard(actor: Actor, publicId: string): Promise<Fail | { kind: "ok"; card: { publicId: string; status: "in_stock" } }> {
  return withOwner(async (tx) => {
    const card = await lockCard(tx, publicId);
    if (!card) return { kind: "not_found" } as const;
    if (card.status !== "held") return { kind: "state", error: "Only a card on hold can be released." } as const;
    assertMove(card.status, "in_stock");
    await tx
      .update(qrCodes)
      .set({ status: "in_stock", claimId: null, ...RESET_COUNTERS })
      .where(eq(qrCodes.id, card.id));
    await audit(tx, {
      actorId: actor.ownerId,
      action: "card.release",
      target: `qr:${card.publicId}`,
      ip: actor.ip,
      meta: { signupsUsed: card.signupsUsed, to: "in_stock" },
    });
    return { kind: "ok", card: { publicId: card.publicId, status: "in_stock" } } as const;
  });
}

export type ReplaceResult =
  | Fail
  | { kind: "ok"; old: { publicId: string; status: "retired" }; new: { publicId: string; status: "active" }; profileId: string | null };

async function lockPair(tx: Tx, a: string, b: string) {
  // Always the same order, so two replaces on the same pair can't deadlock.
  const [first, second] = a < b ? [a, b] : [b, a];
  const one = await lockCard(tx, first);
  const two = await lockCard(tx, second);
  return a < b ? [one, two] : [two, one];
}

/**
 * Replace a damaged or lost card (plan section 5, after step-up): the old card is retired for good
 * (scanning it shows "no longer active"), an in-stock card becomes the account's active card, and the
 * page moves to it. The account keeps its page and analytics. Both cards are audited.
 */
export function replaceCard(actor: Actor, oldId: string, newId: string, reason: string): Promise<ReplaceResult> {
  return withOwner(async (tx): Promise<ReplaceResult> => {
    const [old, next] = await lockPair(tx, oldId, newId);
    if (!old) return { kind: "not_found" };
    if (old.status !== "active" || !old.accountId) return { kind: "state", error: "Only an active card can be replaced." };
    if (!next) return { kind: "state", error: "There is no card with the new ID." };
    if (!isReadyForSetup(next.status)) return { kind: "state", error: "The new card must be in stock (not set up or waiting for approval)." };
    assertMove(old.status, "retired");
    assertReplacementTarget(next.status);

    await tx.update(qrCodes).set({ status: "retired" }).where(eq(qrCodes.id, old.id));
    await tx
      .update(qrCodes)
      .set({ status: "active", accountId: old.accountId, soldAt: sql`now()`, soldBy: actor.ownerId })
      .where(eq(qrCodes.id, next.id));
    const [profile] = await tx.update(profiles).set({ qrId: next.id }).where(eq(profiles.qrId, old.id)).returning({ id: profiles.id });
    const meta = { reason, accountId: old.accountId };
    await audit(tx, { actorId: actor.ownerId, action: "card.retire", target: `qr:${old.publicId}`, ip: actor.ip, meta: { ...meta, replacedBy: next.publicId } });
    await audit(tx, { actorId: actor.ownerId, action: "card.replace", target: `qr:${next.publicId}`, ip: actor.ip, meta: { ...meta, replaces: old.publicId } });
    return {
      kind: "ok",
      old: { publicId: old.publicId, status: "retired" },
      new: { publicId: next.publicId, status: "active" },
      profileId: profile?.id ?? null,
    };
  });
}
