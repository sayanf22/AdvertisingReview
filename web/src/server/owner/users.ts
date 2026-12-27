import { and, count, desc, eq, ilike, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { displayName } from "@/lib/codes";
import { audit } from "../audit";
import { deviceLabel } from "../auth/device";
import { batchCode } from "../cards/codes";
import { signupLimitReached } from "../cards/counters";
import { holdCard, HOLD_REASONS } from "../cards/hold";
import { lockCardById } from "../cards/lock";
import { assertMove } from "../cards/states";
import { hmac, randomDigits } from "../crypto";
import { withOwner, type Tx } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { accounts, approvalCodes, batches, claims, deletionRequests, emailSuppressions, pendingVerifications, profiles, qrCodes, sessions, users } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { LIMITS } from "../limits";
import { limiter } from "../ratelimit";
import { uniqueSlug } from "../profiles/slug";
import { likeEscape, phonePattern } from "./search";

/**
 * Owner decisions on sign-ups and accounts (plan section 4 step 4, section 6). Every action runs in one
 * transaction with the rows locked in the order users → approval_codes → claims → qr_codes (the same
 * order as the approval-code check), and writes the audit log. User ids come from the URL as uuids and
 * are re-checked here: role `user` only, and the state the action needs.
 */

export type UserStatus = (typeof users.$inferSelect)["status"];
export const USER_STATUSES = ["pending", "approved", "suspended", "rejected"] as const satisfies readonly UserStatus[];

export type Actor = { ownerId: string; ip: string };
type Fail = { kind: "not_found" } | { kind: "state"; error: string };

const TEXT = {
  decided: "This sign-up was already decided. Refresh the list.",
  cardChanged: "This sign-up's card changed. Check the card in Codes first.",
  notApproved: "Only an approved account that hasn't entered its code yet can get a new code.",
  notActive: "Only an approved account can be suspended.",
  notSuspended: "Only a suspended account can be reactivated.",
  notWaiting: "Only an approved account that hasn't entered its code yet can be cancelled.",
  waitResend: "Please wait a moment before asking again.",
  resendDay: "This account has had 5 new codes today. Try again tomorrow.",
} as const;

/** The approval-code resend limit is per account and shared by the owner and the user (plan section 9). */
const resendDayLimit = () => limiter("approval_resend_day", LIMITS.approvalCode.resendPerDay);

/** A shop account (role `user`), locked for this transaction; null for unknown ids and other roles. */
export async function lockUser(tx: Tx, id: string) {
  const [user] = await tx.select().from(users).where(and(eq(users.id, id), eq(users.role, "user"))).for("update");
  return user ?? null;
}

/* ------------------------------------------------------------------------------------------------ */
/* List with review signals                                                                           */
/* ------------------------------------------------------------------------------------------------ */

export type OwnerUserRow = {
  id: string;
  email: string;
  name: string;
  businessName: string | null;
  phone: string | null;
  status: UserStatus;
  kind: string | null;
  slug: string | null;
  createdAt: Date;
  approvedAt: Date | null;
  activatedAt: Date | null;
  /** Business name, or the person's name for a personal page (or when no business name was given). */
  displayName: string;
  card: {
    publicId: string;
    status: string;
    batch: { id: string; code: string; name: string };
    signupsUsed: number;
    signupLimit: number;
  } | null;
  /** The sign-up request the owner checks before approving: who sent it, from what, and when. */
  signup: {
    claimId: string;
    status: string;
    createdAt: Date;
    device: string;
  } | null;
  /** "Approval code emailed, not entered yet". */
  awaitingCode: boolean;
  approvalCode: { sentAt: Date; expiresAt: Date; tries: number } | null;
  /** Resend reported this address bounced or complained (webhook); emails to it are skipped. */
  emailProblem: "bounce" | "complaint" | "manual" | null;
  /** The shop asked for its account to be deleted and the owner hasn't erased it yet (FEAT-004). */
  deletion: { requestedAt: Date; reason: string | null } | null;
  /** The owner erased the account: the row is anonymised and its cards are retired. */
  erasedAt: Date | null;
};

export async function listUsers(opts: { status?: UserStatus; q?: string; limit: number; offset: number }) {
  return withOwner(async (tx) => {
    const filters: SQL[] = [eq(users.role, "user")];
    if (opts.status) filters.push(eq(users.status, opts.status));
    const needle = opts.q?.trim();
    if (needle) {
      const pattern = likeEscape(needle);
      const phone = phonePattern(needle);
      filters.push(
        or(ilike(users.email, pattern), ilike(users.name, pattern), ilike(users.businessName, pattern), ...(phone ? [like(users.phone, phone)] : []))!,
      );
    }
    const where = and(...filters);
    const [rows, [total], countRows] = await Promise.all([
      tx.select().from(users).where(where).orderBy(desc(users.createdAt)).limit(opts.limit).offset(opts.offset),
      tx.select({ n: count() }).from(users).where(where),
      tx.select({ status: users.status, n: count() }).from(users).where(eq(users.role, "user")).groupBy(users.status),
    ]);
    const counts = Object.fromEntries(USER_STATUSES.map((s) => [s, 0])) as Record<UserStatus, number>;
    for (const r of countRows) counts[r.status] = Number(r.n);
    return { users: await withSignals(tx, rows), total: Number(total?.n ?? 0), counts };
  });
}

export async function withSignals(tx: Tx, rows: (typeof users.$inferSelect)[]): Promise<OwnerUserRow[]> {
  const ids = rows.map((u) => u.id);
  if (ids.length === 0) return [];
  const [claimRows, codeRows, profileRows, suppressed, requests] = await Promise.all([
    tx.select().from(claims).where(inArray(claims.userId, ids)).orderBy(desc(claims.createdAt)),
    tx.select().from(approvalCodes).where(inArray(approvalCodes.userId, ids)),
    tx.select({ userId: profiles.userId, slug: profiles.slug }).from(profiles).where(inArray(profiles.userId, ids)),
    tx
      .select({ email: emailSuppressions.email, reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(inArray(emailSuppressions.email, rows.map((u) => u.email.toLowerCase()))),
    tx
      .select({ userId: deletionRequests.userId, createdAt: deletionRequests.createdAt, reason: deletionRequests.reason })
      .from(deletionRequests)
      .where(and(inArray(deletionRequests.userId, ids), eq(deletionRequests.status, "open"))),
  ]);
  const requestOf = new Map(requests.map((r) => [r.userId, r]));
  const problemOf = new Map(suppressed.map((s) => [s.email.toLowerCase(), s.reason as OwnerUserRow["emailProblem"]]));
  const claimOf = new Map<string, (typeof claimRows)[number]>();
  for (const c of claimRows) if (!claimOf.has(c.userId)) claimOf.set(c.userId, c);

  const bound = await tx.select().from(qrCodes).where(inArray(qrCodes.accountId, ids));
  const claimCardIds = [...claimOf.values()].map((c) => c.qrId).filter((id) => !bound.some((b) => b.id === id));
  const claimCards = claimCardIds.length ? await tx.select().from(qrCodes).where(inArray(qrCodes.id, claimCardIds)) : [];
  const cards = [...bound, ...claimCards];
  const batchRows = cards.length ? await tx.select().from(batches).where(inArray(batches.id, [...new Set(cards.map((c) => c.batchId))])) : [];

  const batchOf = new Map(batchRows.map((b) => [b.id, b]));
  const codeOf = new Map(codeRows.map((c) => [c.userId, c]));
  const slugOf = new Map(profileRows.map((p) => [p.userId, p.slug]));

  return rows.map((u) => {
    const claim = claimOf.get(u.id);
    // The bound card (active, suspended, retired after a replace: the live one first), else the sign-up's card.
    const own = bound.filter((c) => c.accountId === u.id).sort((a, b) => Number(a.status === "retired") - Number(b.status === "retired"))[0];
    const card = own ?? (claim ? cards.find((c) => c.id === claim.qrId) : undefined);
    const batch = card ? batchOf.get(card.batchId) : undefined;
    const code = codeOf.get(u.id);
    const awaitingCode = u.status === "approved" && !u.activatedAt && !!code && !code.usedAt;
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      businessName: u.businessName,
      phone: u.phone,
      status: u.status,
      kind: u.kind,
      slug: slugOf.get(u.id) ?? null,
      createdAt: u.createdAt,
      approvedAt: u.approvedAt,
      activatedAt: u.activatedAt,
      displayName: displayName(u),
      card:
        card && batch
          ? {
              publicId: card.publicId,
              status: card.status === "sold" ? "in_stock" : card.status,
              batch: { id: batch.id, code: batchCode(batch.seq), name: batch.name },
              signupsUsed: card.signupsUsed,
              signupLimit: LIMITS.signup.perCard,
            }
          : null,
      signup: claim ? { claimId: claim.id, status: claim.status, createdAt: claim.createdAt, device: deviceLabel(claim.userAgent) } : null,
      awaitingCode,
      approvalCode: awaitingCode && code ? { sentAt: code.sentAt, expiresAt: code.expiresAt, tries: code.tries } : null,
      emailProblem: problemOf.get(u.email.toLowerCase()) ?? null,
      deletion: requestOf.has(u.id) ? { requestedAt: requestOf.get(u.id)!.createdAt, reason: requestOf.get(u.id)!.reason } : null,
      erasedAt: u.erasedAt,
    };
  });
}

/* ------------------------------------------------------------------------------------------------ */
/* Approve, resend, reject, hold                                                                      */
/* ------------------------------------------------------------------------------------------------ */

async function lockPendingSignup(tx: Tx, userId: string) {
  const user = await lockUser(tx, userId);
  if (!user) return { fail: { kind: "not_found" } as Fail };
  if (user.status !== "pending") return { fail: { kind: "state", error: TEXT.decided } as Fail };
  const [claim] = await tx
    .select()
    .from(claims)
    .where(and(eq(claims.userId, user.id), eq(claims.status, "pending")))
    .for("update");
  const card = claim ? await lockCardById(tx, claim.qrId) : null;
  if (!claim || !card || card.status !== "claim_pending" || card.claimId !== claim.id) return { fail: { kind: "state", error: TEXT.cardChanged } as Fail };
  return { user, claim, card };
}

async function newApprovalCode(tx: Tx, userId: string) {
  const code = randomDigits(6);
  const values = {
    codeHmac: hmac("pepper", userId, code),
    expiresAt: new Date(Date.now() + LIMITS.approvalCode.lifetimeSeconds * 1000),
    tries: 0,
    sentAt: new Date(),
    usedAt: null,
  };
  await tx.insert(approvalCodes).values({ userId, ...values }).onConflictDoUpdate({ target: approvalCodes.userId, set: values });
  return code;
}

export type ApproveResult = Fail | { kind: "ok"; slug: string; publicId: string };

/**
 * Approve (plan section 4 step 4, after step-up): user, claim and card `approved`; the page address
 * (slug) and the `profiles` row bound to this card; a 6-digit approval code (HMAC only, 7 days,
 * 5 tries) that exists in plain text only in the email.
 */
export async function approveUser(actor: Actor, userId: string): Promise<ApproveResult> {
  for (let attempt = 1; ; attempt++) {
    try {
      const done = await withOwner(async (tx) => {
        const locked = await lockPendingSignup(tx, userId);
        if ("fail" in locked) return { result: locked.fail! };
        const { user, claim, card } = locked;
        const slug = await uniqueSlug(tx, user.businessName ?? user.name);
        await tx.update(users).set({ status: "approved", approvedAt: sql`now()`, approvedBy: actor.ownerId }).where(eq(users.id, user.id));
        await tx.update(claims).set({ status: "approved", decidedAt: sql`now()`, decidedBy: actor.ownerId }).where(eq(claims.id, claim.id));
        assertMove(card.status, "approved");
        await tx.update(qrCodes).set({ status: "approved" }).where(eq(qrCodes.id, card.id));
        await tx.insert(profiles).values({ userId: user.id, qrId: card.id, slug });
        const code = await newApprovalCode(tx, user.id);
        await audit(tx, { actorId: actor.ownerId, action: "user.approve", target: `user:${user.id}`, ip: actor.ip, meta: { qr: card.publicId, slug } });
        return { result: { kind: "ok" as const, slug, publicId: card.publicId }, mail: { to: user.email, code, name: user.name } };
      });
      if ("mail" in done && done.mail) sendEmailLater("approval_code", done.mail.to, { code: done.mail.code, name: done.mail.name });
      return done.result;
    } catch (error) {
      // Two approvals picked the same free slug at the same moment: try the next one.
      if (attempt < 3 && isUniqueViolation(error, "profiles_slug_unique")) continue;
      throw error;
    }
  }
}

export type ResendResult = Fail | { kind: "ok"; waitFor: number } | { kind: "wait"; error: string; waitFor: number };

/** A new approval code (after step-up). The old one stops working. 1 per minute, 5 per day per account. */
export async function resendApprovalCode(actor: Actor, userId: string): Promise<ResendResult> {
  const every = LIMITS.approvalCode.resendEverySeconds;
  const check = await withOwner(async (tx) => {
    const [row] = await tx
      .select({ status: users.status, activatedAt: users.activatedAt, sentAt: approvalCodes.sentAt, usedAt: approvalCodes.usedAt })
      .from(users)
      .leftJoin(approvalCodes, eq(approvalCodes.userId, users.id))
      .where(and(eq(users.id, userId), eq(users.role, "user")));
    return row ?? null;
  });
  if (!check) return { kind: "not_found" };
  if (check.status !== "approved" || check.activatedAt || !check.sentAt || check.usedAt) return { kind: "state", error: TEXT.notApproved };
  const since = (Date.now() - check.sentAt.getTime()) / 1000;
  if (since < every) return { kind: "wait", error: TEXT.waitResend, waitFor: Math.ceil(every - since) };
  const day = await resendDayLimit().consume(userId);
  if (!day.allowed) return { kind: "wait", error: TEXT.resendDay, waitFor: day.retryAfter };

  const done = await withOwner(async (tx) => {
    const user = await lockUser(tx, userId);
    const [current] = await tx.select().from(approvalCodes).where(eq(approvalCodes.userId, userId)).for("update");
    if (!user || user.status !== "approved" || user.activatedAt || !current || current.usedAt) return { result: { kind: "state", error: TEXT.notApproved } as ResendResult };
    // Re-checked under the lock, so two clicks can't both send.
    if (Date.now() - current.sentAt.getTime() < every * 1000) return { result: { kind: "wait", error: TEXT.waitResend, waitFor: every } as ResendResult };
    const code = await newApprovalCode(tx, userId);
    await audit(tx, { actorId: actor.ownerId, action: "approval_code.resend", target: `user:${userId}`, ip: actor.ip, meta: { by: "owner" } });
    return { result: { kind: "ok", waitFor: every } as ResendResult, mail: { to: user.email, code, name: user.name } };
  });
  if ("mail" in done && done.mail) sendEmailLater("approval_code", done.mail.to, { code: done.mail.code, name: done.mail.name });
  return done.result;
}

export type CardResult = Fail | { kind: "ok"; card: { publicId: string; status: string } };

/**
 * Reject (plan section 4): the pending user, its credential and claim are deleted, so whoever has the
 * card can sign up again; the card goes back In stock, or On hold when this was its last allowed sign-up.
 */
export function rejectUser(actor: Actor, userId: string): Promise<CardResult> {
  return withOwner(async (tx): Promise<CardResult> => {
    const locked = await lockPendingSignup(tx, userId);
    if ("fail" in locked) return locked.fail!;
    const { user, card } = locked;
    let status: "in_stock" | "held";
    if (signupLimitReached(card)) {
      await holdCard(tx, card, HOLD_REASONS.thirdRejection, { actorId: actor.ownerId, ip: actor.ip });
      await tx.update(qrCodes).set({ claimId: null }).where(eq(qrCodes.id, card.id));
      status = "held";
    } else {
      assertMove(card.status, "in_stock");
      await tx.update(qrCodes).set({ status: "in_stock", claimId: null }).where(eq(qrCodes.id, card.id));
      status = "in_stock";
    }
    // Cascades to the claim, the credential, sessions and any approval code.
    await tx.delete(users).where(eq(users.id, user.id));
    await audit(tx, { actorId: actor.ownerId, action: "user.reject", target: `user:${user.id}`, ip: actor.ip, meta: { qr: card.publicId, card: status } });
    return { kind: "ok", card: { publicId: card.publicId, status } };
  });
}

/**
 * Cancel approval (step-up): for an approved account whose approval code was never entered, e.g. a
 * mistyped email (the code goes to the wrong inbox) or a password forgotten before the first sign-in
 * (reset links work only for activated accounts). The account is deleted like a rejected sign-up
 * (claim, credential, sessions, approval code and pending verification cascade; the empty page row is
 * deleted first), so the emailed code stops working and the email is free again. The card goes back
 * In stock, or On hold when this was its last allowed sign-up.
 */
export function cancelApproval(actor: Actor, userId: string): Promise<CardResult> {
  return withOwner(async (tx): Promise<CardResult> => {
    const user = await lockUser(tx, userId);
    if (!user) return { kind: "not_found" };
    if (user.status !== "approved" || user.activatedAt) return { kind: "state", error: TEXT.notWaiting };
    await tx.select({ id: approvalCodes.id }).from(approvalCodes).where(eq(approvalCodes.userId, user.id)).for("update");
    const [claim] = await tx
      .select()
      .from(claims)
      .where(and(eq(claims.userId, user.id), eq(claims.status, "approved")))
      .for("update");
    const card = claim ? await lockCardById(tx, claim.qrId) : null;
    if (!claim || !card || card.status !== "approved" || card.claimId !== claim.id || card.accountId) {
      return { kind: "state", error: TEXT.cardChanged };
    }
    let status: "in_stock" | "held";
    if (signupLimitReached(card)) {
      await holdCard(tx, card, HOLD_REASONS.lastApprovalCancelled, { actorId: actor.ownerId, ip: actor.ip });
      await tx.update(qrCodes).set({ claimId: null }).where(eq(qrCodes.id, card.id));
      status = "held";
    } else {
      assertMove(card.status, "in_stock");
      await tx.update(qrCodes).set({ status: "in_stock", claimId: null }).where(eq(qrCodes.id, card.id));
      status = "in_stock";
    }
    // Approval created the page row; nothing can be on it before the first sign-in.
    await tx.delete(profiles).where(eq(profiles.userId, user.id));
    await tx.delete(users).where(eq(users.id, user.id));
    await audit(tx, {
      actorId: actor.ownerId,
      action: "user.cancel_approval",
      target: `user:${user.id}`,
      ip: actor.ip,
      meta: { qr: card.publicId, card: status },
    });
    return { kind: "ok", card: { publicId: card.publicId, status } };
  });
}

/** Hold (suspected fraud): card On hold, user rejected (kept for the record, credential removed). */
export function holdUser(actor: Actor, userId: string): Promise<CardResult> {
  return withOwner(async (tx): Promise<CardResult> => {
    const locked = await lockPendingSignup(tx, userId);
    if ("fail" in locked) return locked.fail!;
    const { user, claim, card } = locked;
    await tx.update(users).set({ status: "rejected" }).where(eq(users.id, user.id));
    await tx
      .update(claims)
      .set({ status: "rejected", decidedAt: sql`now()`, decidedBy: actor.ownerId, decisionNote: "held as suspected fraud" })
      .where(eq(claims.id, claim.id));
    await tx.delete(accounts).where(eq(accounts.userId, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await holdCard(tx, card, HOLD_REASONS.owner, { actorId: actor.ownerId, ip: actor.ip });
    await audit(tx, { actorId: actor.ownerId, action: "user.hold", target: `user:${user.id}`, ip: actor.ip, meta: { qr: card.publicId } });
    return { kind: "ok", card: { publicId: card.publicId, status: "held" } };
  });
}

/* ------------------------------------------------------------------------------------------------ */
/* Suspend, reactivate                                                                                */
/* ------------------------------------------------------------------------------------------------ */

export type AccountResult = Fail | { kind: "ok"; status: UserStatus; publicIds: string[]; profileId: string | null };

async function profileIdOf(tx: Tx, userId: string) {
  const [p] = await tx.select({ id: profiles.id }).from(profiles).where(eq(profiles.userId, userId));
  return p?.id ?? null;
}

/** Suspend: every session ends now, the card stops opening the page, the page shows "no longer active". */
export function suspendUser(actor: Actor, userId: string): Promise<AccountResult> {
  return withOwner(async (tx): Promise<AccountResult> => {
    const user = await lockUser(tx, userId);
    if (!user) return { kind: "not_found" };
    if (user.status !== "approved") return { kind: "state", error: TEXT.notActive };
    await tx.update(users).set({ status: "suspended" }).where(eq(users.id, user.id));
    await tx.delete(sessions).where(eq(sessions.userId, user.id));
    await tx.delete(pendingVerifications).where(eq(pendingVerifications.userId, user.id));
    const cards = await tx
      .select()
      .from(qrCodes)
      .where(and(eq(qrCodes.accountId, user.id), eq(qrCodes.status, "active")))
      .for("update");
    for (const card of cards) {
      assertMove(card.status, "suspended");
      await tx.update(qrCodes).set({ status: "suspended" }).where(eq(qrCodes.id, card.id));
    }
    await audit(tx, { actorId: actor.ownerId, action: "user.suspend", target: `user:${user.id}`, ip: actor.ip, meta: { cards: cards.map((c) => c.publicId) } });
    return { kind: "ok", status: "suspended", publicIds: cards.map((c) => c.publicId), profileId: await profileIdOf(tx, user.id) };
  });
}

export function reactivateUser(actor: Actor, userId: string): Promise<AccountResult> {
  return withOwner(async (tx): Promise<AccountResult> => {
    const user = await lockUser(tx, userId);
    if (!user) return { kind: "not_found" };
    if (user.status !== "suspended") return { kind: "state", error: TEXT.notSuspended };
    await tx.update(users).set({ status: "approved" }).where(eq(users.id, user.id));
    const cards = await tx
      .select()
      .from(qrCodes)
      // A card the owner switched off by itself stays off (it is switched on in Codes).
      .where(and(eq(qrCodes.accountId, user.id), eq(qrCodes.status, "suspended"), isNull(qrCodes.switchedOffAt)))
      .for("update");
    for (const card of cards) {
      assertMove(card.status, "active");
      await tx.update(qrCodes).set({ status: "active" }).where(eq(qrCodes.id, card.id));
    }
    await audit(tx, { actorId: actor.ownerId, action: "user.reactivate", target: `user:${user.id}`, ip: actor.ip, meta: { cards: cards.map((c) => c.publicId) } });
    return { kind: "ok", status: "approved", publicIds: cards.map((c) => c.publicId), profileId: await profileIdOf(tx, user.id) };
  });
}
