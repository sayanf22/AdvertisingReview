import { and, count, desc, eq, gte, ilike, inArray, like, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { displayName, formatId, normalizeCode } from "@/lib/codes";
import type { ProfileKind } from "@/lib/types";
import { addDays, ANALYTICS_TIME_ZONE, shopDay } from "../analytics/time";
import { audit } from "../audit";
import { accountCards, ensureMainCard } from "../cards/account-cards";
import { freshPublicIds } from "../cards/batches";
import { batchCode } from "../cards/codes";
import { RESET_COUNTERS } from "../cards/counters";
import { lockCard } from "../cards/lock";
import { buildFrontsFile, frontsFileNames } from "../cards/print-file";
import { assertMove, assertReplacementTarget, foldLegacySold, isReadyForSetup, READY_FOR_SETUP, type CardStatus } from "../cards/states";
import { config } from "../config";
import { withOwner, type Tx } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { batches, claims, profiles, qrCodes, scanEvents, users } from "../db/schema";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import { likeEscape, phonePattern } from "./search";
import { lockUser } from "./users";

/**
 * Owner console, Codes (plan sections 2, 5, 7): every card across batches, deactivating and releasing
 * cards, and an account's cards (FEAT-001): replace, switch off and on, add a card from stock, and more
 * cards for a shop (reprint the same card, or new cards bound to it). A card is bound to one account
 * for good; an account can have several cards, and every active one opens its page. Cards have no card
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
  /** The account's page (every card of the account opens it). */
  slug: string | null;
  /** The owner switched this one card off (status `suspended`); switch on brings it back. */
  switchedOff: boolean;
  /** The account's person (cards with an account only). */
  owner: { name: string } | null;
  /** The account's page type, null until they pick one (or for cards without an account). */
  kind: ProfileKind | null;
  /** Active cards: QR scans + NFC taps of this card and visitors (counted once per day) over the last 30 shop days. */
  stats: { scans: number; visitors: number } | null;
};

/** Days in the per-card numbers on the card list. */
export const CARD_STATS_DAYS = 30;
const LOCAL_DAY = sql`(${scanEvents.createdAt} at time zone ${sql.raw(`'${ANALYTICS_TIME_ZONE}'`)})::date`;
const dayStart = (day: string) => sql`(${day}::date::timestamp at time zone ${sql.raw(`'${ANALYTICS_TIME_ZONE}'`)})`;

/**
 * Scans + taps and visitors of each card over the last 30 shop days, from the raw events (kept 90
 * days). Visitor hashes change every shop day, so visitors are unique per day, added up.
 */
export async function cardStats(tx: Tx, cardIds: string[], now = new Date()) {
  const out = new Map<string, { scans: number; visitors: number }>();
  if (cardIds.length === 0) return out;
  const today = shopDay(now);
  const rows = await tx
    .select({ qrId: scanEvents.qrId, scans: count(), visitors: sql<number>`count(distinct ${scanEvents.visitorHash})` })
    .from(scanEvents)
    .where(
      and(
        inArray(scanEvents.qrId, cardIds),
        inArray(scanEvents.medium, ["qr", "nfc"]),
        gte(scanEvents.createdAt, dayStart(addDays(today, -(CARD_STATS_DAYS - 1)))),
        lt(scanEvents.createdAt, dayStart(addDays(today, 1))),
      ),
    )
    .groupBy(scanEvents.qrId, LOCAL_DAY);
  for (const r of rows) {
    const s = out.get(r.qrId) ?? { scans: 0, visitors: 0 };
    s.scans += Number(r.scans);
    s.visitors += Number(r.visitors);
    out.set(r.qrId, s);
  }
  return out;
}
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
          id: qrCodes.id,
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
          switchedOff: sql<boolean>`${qrCodes.switchedOffAt} is not null`,
        })
        .from(qrCodes)
        .innerJoin(batches, eq(batches.id, qrCodes.batchId))
        .leftJoin(users, eq(users.id, qrCodes.accountId))
        .leftJoin(claims, eq(claims.id, qrCodes.claimId))
        .leftJoin(profiles, eq(profiles.userId, qrCodes.accountId));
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
    const stats = await cardStats(
      tx,
      rows.filter((r) => r.status === "active").map((r) => r.id),
    );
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
          switchedOff: r.switchedOff,
          owner: r.accountId ? { name: r.accountName! } : null,
          kind: r.accountId ? r.kind : null,
          stats: r.status === "active" ? (stats.get(r.id) ?? { scans: 0, visitors: 0 }) : null,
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

/* ------------------------------------------------------------------------------------------------ */
/* Several cards per account (FEAT-001): replace, switch off/on, add from stock, more cards           */
/* ------------------------------------------------------------------------------------------------ */

/** What a route needs to drop the scan cache and expire the page after a card change. */
export type Refresh = { publicIds: string[]; profileId: string | null; slug: string | null };
type Limited = { kind: "limited"; retryAfter: number };

const CARD_TEXT = {
  notActive: "Only an active card can be replaced.",
  accountNotApproved: "Activate the account first in Users.",
  noNewCard: "There is no card with the new ID.",
  newNotInStock: "The new card must be in stock (not set up or waiting for approval).",
  switchOffActive: "Only an active card can be switched off.",
  switchOnOff: "Only a switched-off card can be switched on.",
  noStockCard: "There is no card with this ID.",
  stockNotInStock: "Only a card in stock can be added (not set up or waiting for approval).",
  shopNotReady: "Only an approved shop that has finished set-up and has a card can get more cards.",
  shopNeedsActive: "This shop needs an active card first.",
  reprintActive: "Only an active card of an approved shop can be printed again.",
} as const;

/** Reprint, new cards and add from stock share one limit per owner. */
const ownerCardsLimiter = () => limiter("owner_cards_1h", LIMITS.ownerCards.filesPerHour);

/**
 * The card's account for a card-first action, read without a lock: then the user is locked, then the
 * card (lock order users → qr_codes), and the caller re-checks the card under its lock.
 */
async function lockCardWithAccount(tx: Tx, publicId: string) {
  const [peek] = await tx.select({ accountId: qrCodes.accountId }).from(qrCodes).where(eq(qrCodes.publicId, publicId));
  if (!peek) return null;
  const user = peek.accountId ? await lockUser(tx, peek.accountId) : null;
  const card = await lockCard(tx, publicId);
  if (!card) return null;
  return { card, user: user && card.accountId === user.id ? user : null };
}

export type ReplaceResult =
  | Fail
  | ({
      kind: "ok";
      old: { publicId: string; status: "active" | "suspended" };
      new: { publicId: string; status: "active" };
    } & Refresh);

async function lockPair(tx: Tx, a: string, b: string) {
  // Always the same order, so two replaces on the same pair can't deadlock.
  const [first, second] = a < b ? [a, b] : [b, a];
  const one = await lockCard(tx, first);
  const two = await lockCard(tx, second);
  return a < b ? [one, two] : [two, one];
}

/**
 * Replace a damaged or lost card (plan section 5, after step-up): an in-stock card becomes an active
 * card of the same account and its main card (My QR). `keepOld` keeps the old card active too (both
 * open the page); otherwise the old card is switched off, which the owner can undo with switch on.
 * A card is never moved to another account (qr_binding_guard). Both cards are audited.
 */
export function replaceCard(actor: Actor, oldId: string, newId: string, reason: string, keepOld: boolean): Promise<ReplaceResult> {
  return withOwner(async (tx): Promise<ReplaceResult> => {
    const [peek] = await tx.select({ accountId: qrCodes.accountId }).from(qrCodes).where(eq(qrCodes.publicId, oldId));
    if (!peek) return { kind: "not_found" };
    const user = peek.accountId ? await lockUser(tx, peek.accountId) : null;
    const [old, next] = await lockPair(tx, oldId, newId);
    if (!old) return { kind: "not_found" };
    if (old.status !== "active" || !old.accountId || !user || old.accountId !== user.id) return { kind: "state", error: CARD_TEXT.notActive };
    if (user.status !== "approved") return { kind: "state", error: CARD_TEXT.accountNotApproved };
    if (!next) return { kind: "state", error: CARD_TEXT.noNewCard };
    if (!isReadyForSetup(next.status)) return { kind: "state", error: CARD_TEXT.newNotInStock };
    assertReplacementTarget(next.status);

    await tx
      .update(qrCodes)
      .set({ status: "active", accountId: user.id, claimId: null, soldAt: sql`now()`, soldBy: actor.ownerId })
      .where(eq(qrCodes.id, next.id));
    const [profile] = await tx.update(profiles).set({ qrId: next.id }).where(eq(profiles.userId, user.id)).returning({ id: profiles.id, slug: profiles.slug });
    if (!keepOld) {
      assertMove(old.status, "suspended");
      await tx.update(qrCodes).set({ status: "suspended", switchedOffAt: sql`now()` }).where(eq(qrCodes.id, old.id));
      await audit(tx, {
        actorId: actor.ownerId,
        action: "card.switch_off",
        target: `qr:${old.publicId}`,
        ip: actor.ip,
        meta: { reason, replacedBy: next.publicId, accountId: user.id },
      });
    }
    await audit(tx, {
      actorId: actor.ownerId,
      action: "card.replace",
      target: `qr:${next.publicId}`,
      ip: actor.ip,
      meta: { replaces: old.publicId, keepOld, reason, accountId: user.id },
    });
    return {
      kind: "ok",
      old: { publicId: old.publicId, status: keepOld ? "active" : "suspended" },
      new: { publicId: next.publicId, status: "active" },
      publicIds: [old.publicId, next.publicId],
      profileId: profile?.id ?? null,
      slug: profile?.slug ?? null,
    };
  });
}

export type SwitchResult = Fail | ({ kind: "ok"; card: { publicId: string; status: "active" | "suspended" } } & Refresh);

/**
 * Switch one card off (no step-up, like Deactivate): it stops opening the page and shows "no longer
 * opens a page", while the shop's other cards keep working. Reversible with switch on. Switching off
 * the last active card is allowed: the page is then offline until a card is switched on.
 */
export function switchCardOff(actor: Actor, publicId: string): Promise<SwitchResult> {
  return withOwner(async (tx): Promise<SwitchResult> => {
    const locked = await lockCardWithAccount(tx, publicId);
    if (!locked) return { kind: "not_found" };
    const { card, user } = locked;
    if (card.status !== "active" || !user) return { kind: "state", error: CARD_TEXT.switchOffActive };
    if (user.status !== "approved") return { kind: "state", error: CARD_TEXT.accountNotApproved };
    assertMove(card.status, "suspended");
    await tx.update(qrCodes).set({ status: "suspended", switchedOffAt: sql`now()` }).where(eq(qrCodes.id, card.id));
    const page = await ensureMainCard(tx, user.id);
    await audit(tx, { actorId: actor.ownerId, action: "card.switch_off", target: `qr:${card.publicId}`, ip: actor.ip, meta: { accountId: user.id } });
    return { kind: "ok", card: { publicId: card.publicId, status: "suspended" }, publicIds: [card.publicId], profileId: page?.profileId ?? null, slug: page?.slug ?? null };
  });
}

/** Switch a switched-off card back on. Refused while its account is suspended (reactivate it in Users). */
export function switchCardOn(actor: Actor, publicId: string): Promise<SwitchResult> {
  return withOwner(async (tx): Promise<SwitchResult> => {
    const locked = await lockCardWithAccount(tx, publicId);
    if (!locked) return { kind: "not_found" };
    const { card, user } = locked;
    if (card.status !== "suspended" || !user) return { kind: "state", error: CARD_TEXT.switchOnOff };
    if (user.status !== "approved") return { kind: "state", error: CARD_TEXT.accountNotApproved };
    if (!card.switchedOffAt) return { kind: "state", error: CARD_TEXT.switchOnOff };
    assertMove(card.status, "active");
    await tx.update(qrCodes).set({ status: "active", switchedOffAt: null }).where(eq(qrCodes.id, card.id));
    const page = await ensureMainCard(tx, user.id);
    await audit(tx, { actorId: actor.ownerId, action: "card.switch_on", target: `qr:${card.publicId}`, ip: actor.ip, meta: { accountId: user.id } });
    return { kind: "ok", card: { publicId: card.publicId, status: "active" }, publicIds: [card.publicId], profileId: page?.profileId ?? null, slug: page?.slug ?? null };
  });
}

/** A shop that may get more cards: approved, set up (approval code entered) and with a card that isn't retired. */
async function lockShop(tx: Tx, userId: string) {
  const user = await lockUser(tx, userId);
  if (!user) return { fail: { kind: "not_found" } as Fail };
  const cards = await accountCards(tx, user.id, { lock: true });
  if (user.status !== "approved" || !user.activatedAt || !cards.some((c) => c.status !== "retired")) {
    return { fail: { kind: "state", error: CARD_TEXT.shopNotReady } as Fail };
  }
  return { user, cards };
}

export type AddCardResult = Fail | Limited | ({ kind: "ok"; card: { publicId: string; status: "active" } } & Refresh);

/** Add a card from stock to a shop (step-up): the in-stock card becomes active and opens the shop's page. */
export function addStockCard(actor: Actor, userId: string, publicId: string): Promise<AddCardResult> {
  return withOwner(async (tx): Promise<AddCardResult> => {
    const shop = await lockShop(tx, userId);
    if ("fail" in shop) return shop.fail!;
    const card = await lockCard(tx, publicId);
    if (!card) return { kind: "state", error: CARD_TEXT.noStockCard };
    if (!isReadyForSetup(card.status)) return { kind: "state", error: CARD_TEXT.stockNotInStock };
    assertReplacementTarget(card.status);
    const allowed = await ownerCardsLimiter().consume(actor.ownerId);
    if (!allowed.allowed) return { kind: "limited", retryAfter: allowed.retryAfter };
    await tx
      .update(qrCodes)
      .set({ status: "active", accountId: shop.user.id, claimId: null, soldAt: sql`now()`, soldBy: actor.ownerId })
      .where(eq(qrCodes.id, card.id));
    const page = await ensureMainCard(tx, shop.user.id);
    await audit(tx, { actorId: actor.ownerId, action: "card.add_to_account", target: `qr:${card.publicId}`, ip: actor.ip, meta: { accountId: shop.user.id } });
    return { kind: "ok", card: { publicId: card.publicId, status: "active" }, publicIds: [card.publicId], profileId: page?.profileId ?? null, slug: page?.slug ?? null };
  });
}

export type CardsFileResult = Fail | Limited | ({ kind: "ok"; zip: Uint8Array; filename: string } & Refresh);

/**
 * More cards for this shop, Same card (step-up): `copies` print pages of one card's front. Every copy
 * is the same card (same QR, printed ID and NFC link), so switching the card off stops every copy. The
 * file has no secret; it is built now and never stored. Audited.
 */
export async function reprintCard(actor: Actor, publicId: string, copies: number): Promise<CardsFileResult> {
  const found = await withOwner(async (tx) => {
    const [row] = await tx
      .select({ card: qrCodes, user: users })
      .from(qrCodes)
      .leftJoin(users, and(eq(users.id, qrCodes.accountId), eq(users.role, "user")))
      .where(eq(qrCodes.publicId, publicId));
    return row ?? null;
  });
  if (!found) return { kind: "not_found" };
  const { card, user } = found;
  if (card.status !== "active" || card.switchedOffAt || !user || user.status !== "approved") return { kind: "state", error: CARD_TEXT.reprintActive };
  const allowed = await ownerCardsLimiter().consume(actor.ownerId);
  if (!allowed.allowed) return { kind: "limited", retryAfter: allowed.retryAfter };

  const code = formatId(card.publicId);
  const zip = await buildFrontsFile({ code, name: displayName(user) }, [{ publicId: card.publicId, copies }], config().APP_URL);
  await withOwner((tx) =>
    audit(tx, { actorId: actor.ownerId, action: "card.reprint", target: `qr:${card.publicId}`, ip: actor.ip, meta: { copies, accountId: user.id } }),
  );
  return { kind: "ok", zip, filename: frontsFileNames(code).zip, publicIds: [], profileId: null, slug: null };
}

/**
 * More cards for this shop, New card (step-up): `count` new cards (fresh random ids, like a batch),
 * bound to the shop's account and active in one transaction, so they never pass through In stock and
 * nobody else can set them up. They sit in a batch row marked `issued_for` (not listed on Batches).
 * The print file (fronts + CSV) is built now and never stored; a lost one is recovered with Same card.
 */
export async function issueCardsForAccount(actor: Actor, userId: string, count: number): Promise<CardsFileResult> {
  for (let attempt = 1; ; attempt++) {
    const ids = await freshPublicIds(count);
    try {
      const done = await withOwner(async (tx) => {
        const shop = await lockShop(tx, userId);
        if ("fail" in shop) return shop.fail!;
        const { user, cards } = shop;
        if (!cards.some((c) => c.status === "active")) return { kind: "state", error: CARD_TEXT.shopNeedsActive } as const;
        const allowed = await ownerCardsLimiter().consume(actor.ownerId);
        if (!allowed.allowed) return { kind: "limited", retryAfter: allowed.retryAfter } as const;
        const name = displayName(user);
        const [batch] = await tx
          .insert(batches)
          .values({
            name: `Cards for ${name}`.slice(0, 60),
            size: count,
            status: "ready",
            createdBy: actor.ownerId,
            issuedFor: user.id,
            printFileDownloadedAt: sql`now()`,
          })
          .returning();
        await tx.insert(qrCodes).values(
          ids.map((publicId) => ({
            publicId,
            batchId: batch!.id,
            status: "active" as const,
            accountId: user.id,
            soldAt: sql`now()`,
            soldBy: actor.ownerId,
          })),
        );
        const page = await ensureMainCard(tx, user.id);
        await audit(tx, {
          actorId: actor.ownerId,
          action: "card.issue_for_account",
          target: `user:${user.id}`,
          ip: actor.ip,
          meta: { publicIds: ids, batchId: batch!.id },
        });
        return { kind: "ok", name, code: batchCode(batch!.seq), page } as const;
      });
      if (done.kind !== "ok") return done;
      const zip = await buildFrontsFile({ code: done.code, name: done.name }, ids.map((publicId) => ({ publicId, copies: 1 })), config().APP_URL);
      return { kind: "ok", zip, filename: frontsFileNames(done.code).zip, publicIds: ids, profileId: done.page?.profileId ?? null, slug: done.page?.slug ?? null };
    } catch (error) {
      // Another batch took one of the ids between the check and the insert: try new ones.
      if (attempt < 3 && isUniqueViolation(error, "qr_codes_public_id_unique")) continue;
      throw error;
    }
  }
}
