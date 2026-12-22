import { and, count, desc, eq, ilike, like, or, sql, type SQL } from "drizzle-orm";
import { normalizeCode } from "@/lib/codes";
import { audit } from "../audit";
import { batchCode } from "../cards/codes";
import { RESET_COUNTERS } from "../cards/counters";
import { lockCard } from "../cards/lock";
import { assertMove, assertReplacementTarget, type CardStatus } from "../cards/states";
import { withOwner, type Tx } from "../db/context";
import { batches, claimTickets, profiles, qrCodes, users } from "../db/schema";

/**
 * Owner console, Codes (plan sections 2, 5, 7): every card across batches (never a card code), release
 * of held cards and "replace damaged card", the only way an account's card can change.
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
  status: CardStatus;
  batch: { id: string; code: string; name: string };
  createdAt: Date;
  soldAt: Date | null;
  lockedUntil: Date | null;
  codeFailsTotal: number;
  signupsUsed: number;
  account: { id: string; businessName: string | null; email: string } | null;
  slug: string | null;
};

const likeEscape = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function listCodes(opts: { status?: CardStatus; q?: string; batchId?: string; limit: number; offset: number }) {
  return withOwner(async (tx) => {
    const scope: SQL[] = [];
    if (opts.batchId) scope.push(eq(qrCodes.batchId, opts.batchId));
    const filters = [...scope];
    if (opts.status) filters.push(eq(qrCodes.status, opts.status));
    const needle = opts.q?.trim();
    if (needle) {
      const alternatives: SQL[] = [ilike(users.businessName, likeEscape(needle)), ilike(batches.name, likeEscape(needle))];
      const id = normalizeCode(needle.replace(/^AR-?/i, ""));
      if (id.length >= 2) alternatives.push(like(qrCodes.publicId, `%${id}%`));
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
          soldAt: qrCodes.soldAt,
          lockedUntil: qrCodes.lockedUntil,
          codeFailsTotal: qrCodes.codeFailsTotal,
          signupsUsed: qrCodes.signupsUsed,
          accountId: users.id,
          businessName: users.businessName,
          email: users.email,
          slug: profiles.slug,
        })
        .from(qrCodes)
        .innerJoin(batches, eq(batches.id, qrCodes.batchId))
        .leftJoin(users, eq(users.id, qrCodes.accountId))
        .leftJoin(profiles, eq(profiles.qrId, qrCodes.id));

    const [rows, [total], countRows] = await Promise.all([
      base().where(where).orderBy(desc(batches.seq), qrCodes.publicId).limit(opts.limit).offset(opts.offset),
      tx
        .select({ n: count() })
        .from(qrCodes)
        .innerJoin(batches, eq(batches.id, qrCodes.batchId))
        .leftJoin(users, eq(users.id, qrCodes.accountId))
        .where(where),
      tx
        .select({ status: qrCodes.status, n: count() })
        .from(qrCodes)
        .where(scope.length ? and(...scope) : undefined)
        .groupBy(qrCodes.status),
    ]);
    const counts = Object.fromEntries(CARD_STATUSES.map((s) => [s, 0])) as Record<CardStatus, number>;
    for (const r of countRows) counts[r.status] = Number(r.n);
    const all = Object.values(counts).reduce((a, b) => a + b, 0);
    return {
      codes: rows.map(
        (r): OwnerCodeRow => ({
          publicId: r.publicId,
          status: r.status,
          batch: { id: r.batchId, code: batchCode(r.seq), name: r.batchName },
          createdAt: r.createdAt,
          soldAt: r.soldAt,
          lockedUntil: r.lockedUntil,
          codeFailsTotal: r.codeFailsTotal,
          signupsUsed: r.signupsUsed,
          account: r.accountId ? { id: r.accountId, businessName: r.businessName, email: r.email! } : null,
          slug: r.slug,
        }),
      ),
      total: Number(total?.n ?? 0),
      counts: { all, ...counts },
    };
  });
}

type Fail = { kind: "not_found" } | { kind: "state"; error: string };

/** Release a held card after checking it: back to Sold for its buyer, every counter at zero. */
export function releaseCard(actor: Actor, publicId: string): Promise<Fail | { kind: "ok"; card: { publicId: string; status: "sold" } }> {
  return withOwner(async (tx) => {
    const card = await lockCard(tx, publicId);
    if (!card) return { kind: "not_found" } as const;
    if (card.status !== "held") return { kind: "state", error: "Only a card on hold can be released." } as const;
    assertMove(card.status, "sold");
    await tx
      .update(qrCodes)
      .set({ status: "sold", claimId: null, ...RESET_COUNTERS })
      .where(eq(qrCodes.id, card.id));
    await tx.delete(claimTickets).where(eq(claimTickets.qrId, card.id));
    await audit(tx, {
      actorId: actor.ownerId,
      action: "card.release",
      target: `qr:${card.publicId}`,
      ip: actor.ip,
      meta: { failsTotal: card.codeFailsTotal, signupsUsed: card.signupsUsed },
    });
    return { kind: "ok", card: { publicId: card.publicId, status: "sold" } } as const;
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
    if (next.status !== "in_stock") return { kind: "state", error: "The new card must be in stock (not sold or set up)." };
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
