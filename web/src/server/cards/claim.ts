import { and, eq, gt, sql } from "drizzle-orm";
import { audit } from "../audit";
import { hashPassword } from "../auth/argon2";
import { isEmail, normalizeEmail } from "../auth/email";
import { passwordRejection } from "../auth/password-policy";
import { randomToken, hmac, sha256 } from "../crypto";
import { withSystem } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { accounts, claims, claimTickets, qrCodes, users } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { secureApp, serializeCookie } from "../http/cookies";
import { LIMITS } from "../limits";
import { alertOwners } from "../owners";
import { limiter } from "../ratelimit";
import { countCircuit } from "../security-state";
import { verifyTurnstile } from "../turnstile";
import { cardCodeMatches } from "./codes";
import { lockedFor, recordWrongCode, resetCodeRun, signupLimitReached } from "./counters";
import { holdCard, HOLD_REASONS, notifyHeld, type HeldNotice } from "./hold";
import { lockCard, lockCardById } from "./lock";
import { assertMove } from "./states";

/**
 * Card set-up (plan section 4 steps 2–3, section 9).
 *
 * Step 2, card code: only a Sold card accepts its code. Wrong codes count per card (5 in a row → 30-minute
 * lock, 10 in total → On hold + owner email), per IP and globally; the answer never says how close a
 * guess was. The right code gives a claim ticket: 32 random bytes in an HttpOnly, SameSite=Strict cookie
 * for 30 minutes, stored only as SHA-256, bound to the card and its code version.
 *
 * Step 3, sign-up: needs the ticket (single use). New email → pending user (Argon2id credential), claim,
 * card `claim_pending`, owner emailed. Email that already has an account → nothing changes on the card
 * (it stays Sold for its buyer) and that address is told. Both answer the same "waiting for approval",
 * padded to at least 1.2 s.
 *
 * Texts are the ones the screens already show (src/lib/claims.ts).
 */

export const TEXT = {
  notSettable: "This card can't be set up right now. Please contact the shop.",
  locked: "Too many wrong codes. This card is locked for a while.",
  wrong: (left: number) => `That code doesn't match this card. ${left} tries left.`,
  held: "Too many wrong codes. This card is on hold. Please contact the shop.",
  signupLimit: "This card has reached its sign-up limit. Please contact the shop.",
  restart: "This card can't be set up right now. Start again from the card.",
  email: "Enter a valid email address.",
  names: "Add your name and business name.",
  phone: "Check the phone number.",
  tooMany: "Too many tries from this network. Please try again later.",
} as const;

/** Every sign-up answer that could depend on the email takes at least this long. */
export const SIGNUP_MIN_MS = 1200;

export function claimCookieName() {
  return secureApp() ? "__Host-dtt_claim" : "dtt_claim";
}

export function claimCookie(token: string, maxAge: number) {
  return serializeCookie(claimCookieName(), token, { maxAge, path: "/", sameSite: "Strict" });
}

const codeLimits = {
  ipHour: () => limiter("claim_code_ip_1h", LIMITS.cardCode.perIpHour),
  ipDay: () => limiter("claim_code_ip_1d", LIMITS.cardCode.perIpDay),
};
const signupLimits = {
  ipHour: () => limiter("signup_ip_1h", LIMITS.signup.perIpHour),
  ipDay: () => limiter("signup_ip_1d", LIMITS.signup.perIpDay),
  email: () => limiter("signup_email_1d", LIMITS.signup.perEmailDay),
};

type Limited = { kind: "limited"; retryAfter: number };

/** Counts one request against both per-IP windows. */
async function consumeIp(pair: { ipHour: () => ReturnType<typeof limiter>; ipDay: () => ReturnType<typeof limiter> }, ip: string): Promise<Limited | null> {
  const [hour, day] = await Promise.all([pair.ipHour().consume(ip), pair.ipDay().consume(ip)]);
  if (!hour.allowed) return { kind: "limited", retryAfter: hour.retryAfter };
  if (!day.allowed) return { kind: "limited", retryAfter: day.retryAfter };
  return null;
}

/* ------------------------------------------------------------------------------------------------ */
/* Step 2: card code                                                                                  */
/* ------------------------------------------------------------------------------------------------ */

export type CodeAnswer = { error: string; triesLeft?: number; lockedFor?: number; held?: true };
export type CodeResult = Limited | { kind: "turnstile" } | { kind: "ok"; token: string } | { kind: "refused"; body: CodeAnswer };

export async function checkCardCode(input: { publicId: string | null; code: string; turnstileToken: string }, ip: string): Promise<CodeResult> {
  const limited = await consumeIp(codeLimits, ip);
  if (limited) return limited;
  if (!(await verifyTurnstile(input.turnstileToken, { ip, action: "card_code" }))) return { kind: "turnstile" };
  const { publicId } = input;
  if (!publicId) return { kind: "refused", body: { error: TEXT.notSettable } };

  type Step = { result: CodeResult; held?: HeldNotice; wrong?: true };
  const step = await withSystem(async (tx): Promise<Step> => {
    const card = await lockCard(tx, publicId);
    if (!card || card.status !== "sold") return { result: { kind: "refused", body: { error: TEXT.notSettable } } };
    const locked = lockedFor(card);
    if (locked > 0) return { result: { kind: "refused", body: { error: TEXT.locked, triesLeft: 0, lockedFor: locked } } };
    if (signupLimitReached(card)) {
      const held = await holdCard(tx, card, HOLD_REASONS.signupLimit, { actorId: null, ip });
      return { result: { kind: "refused", body: { error: TEXT.signupLimit, triesLeft: 0, held: true } }, held };
    }

    if (cardCodeMatches(card, input.code)) {
      await resetCodeRun(tx, card);
      const token = randomToken();
      await tx.insert(claimTickets).values({
        tokenHash: sha256(token),
        qrId: card.id,
        cardCodeVersion: card.cardCodeVersion,
        expiresAt: new Date(Date.now() + LIMITS.cardCode.ticketSeconds * 1000),
      });
      await audit(tx, { actorId: null, action: "claim.code_ok", target: `qr:${card.publicId}`, ip });
      return { result: { kind: "ok", token } };
    }

    const outcome = await recordWrongCode(tx, card);
    if (outcome.kind === "hold") {
      const held = await holdCard(tx, card, HOLD_REASONS.wrongCodes, { actorId: null, ip });
      return { result: { kind: "refused", body: { error: TEXT.held, triesLeft: 0, held: true } }, held, wrong: true };
    }
    if (outcome.kind === "locked") {
      return { result: { kind: "refused", body: { error: TEXT.locked, triesLeft: 0, lockedFor: outcome.lockedFor } }, wrong: true };
    }
    return { result: { kind: "refused", body: { error: TEXT.wrong(outcome.triesLeft), triesLeft: outcome.triesLeft } }, wrong: true };
  });

  notifyHeld(step.held);
  if (step.wrong) await countCircuit("card_code");
  return step.result;
}

/* ------------------------------------------------------------------------------------------------ */
/* Step 3: sign-up                                                                                    */
/* ------------------------------------------------------------------------------------------------ */

export type SignupFields = { email: string; password: string; ownerName: string; businessName: string; phone?: string | null };

/** D25: spaces and dashes removed, a 10-digit number gets +91, the result must be E.164. */
export function normalizePhone(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false } {
  const compact = (raw ?? "").replace(/[\s-]/g, "");
  if (compact === "") return { ok: true, value: null };
  const value = /^\d{10}$/.test(compact) ? `+91${compact}` : compact;
  return /^\+[1-9]\d{7,14}$/.test(value) ? { ok: true, value } : { ok: false };
}

type CleanSignup = { email: string; password: string; name: string; business: string; phone: string | null };

/** Field rules with the screen's messages, then the password policy (D8: local rules + breached check). */
export async function validateSignup(fields: SignupFields): Promise<{ ok: true; value: CleanSignup } | { ok: false; error: string }> {
  const email = normalizeEmail(fields.email);
  const name = fields.ownerName.trim();
  const business = fields.businessName.trim();
  if (!isEmail(email)) return { ok: false, error: TEXT.email };
  if (name.length < 2 || name.length > 60 || business.length < 2 || business.length > 60) return { ok: false, error: TEXT.names };
  const phone = normalizePhone(fields.phone);
  if (!phone.ok) return { ok: false, error: TEXT.phone };
  const problem = await passwordRejection(fields.password, { email, name, business });
  if (problem) return { ok: false, error: problem };
  return { ok: true, value: { email, password: fields.password, name, business, phone: phone.value } };
}

/** A live ticket for this cookie value (not spent here). */
export async function findTicket(token: string | null) {
  if (!token || token.length > 100) return null;
  const rows = await withSystem((tx) =>
    tx
      .select({ qrId: claimTickets.qrId, version: claimTickets.cardCodeVersion })
      .from(claimTickets)
      .where(and(eq(claimTickets.tokenHash, sha256(token)), gt(claimTickets.expiresAt, sql`now()`)))
      .limit(1),
  );
  return rows[0] ?? null;
}

export type SignupResult =
  | Limited
  | { kind: "no_ticket" }
  | { kind: "turnstile" }
  | { kind: "invalid"; error: string }
  | { kind: "restart"; error: string }
  | { kind: "accepted" };

type Outcome = { kind: "created" } | { kind: "existing"; email: string } | { kind: "restart"; error: string; held?: HeldNotice };

async function signupTransaction(token: string, s: CleanSignup, passwordHash: string, ctx: { ip: string; userAgent: string }): Promise<Outcome> {
  return withSystem(async (tx): Promise<Outcome> => {
    // Spend the ticket first: of two requests with the same ticket only one gets past this line.
    const [ticket] = await tx
      .delete(claimTickets)
      .where(and(eq(claimTickets.tokenHash, sha256(token)), gt(claimTickets.expiresAt, sql`now()`)))
      .returning({ qrId: claimTickets.qrId, version: claimTickets.cardCodeVersion });
    if (!ticket) return { kind: "restart", error: TEXT.restart };
    const card = await lockCardById(tx, ticket.qrId);
    if (!card || card.status !== "sold" || card.cardCodeVersion !== ticket.version) return { kind: "restart", error: TEXT.restart };
    if (signupLimitReached(card)) {
      const held = await holdCard(tx, card, HOLD_REASONS.signupLimit, { actorId: null, ip: ctx.ip });
      return { kind: "restart", error: TEXT.signupLimit, held };
    }

    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, s.email)).limit(1);
    if (existing) {
      await tx
        .update(qrCodes)
        .set({ signupsUsed: sql`${qrCodes.signupsUsed} + 1` })
        .where(eq(qrCodes.id, card.id));
      await audit(tx, { actorId: null, action: "claim.signup", target: `qr:${card.publicId}`, ip: ctx.ip, meta: { existingEmail: true } });
      return { kind: "existing", email: s.email };
    }

    const [user] = await tx
      .insert(users)
      .values({ name: s.name, email: s.email, businessName: s.business, phone: s.phone, role: "user", status: "pending", emailVerified: false })
      .returning({ id: users.id });
    await tx.insert(accounts).values({ accountId: user!.id, providerId: "credential", userId: user!.id, password: passwordHash });
    const [claim] = await tx
      .insert(claims)
      .values({
        qrId: card.id,
        userId: user!.id,
        email: s.email,
        name: s.name,
        business: s.business,
        phone: s.phone,
        status: "pending",
        ipHash: hmac("ip", ctx.ip),
        userAgent: ctx.userAgent.slice(0, 300) || null,
      })
      .returning({ id: claims.id });
    assertMove(card.status, "claim_pending");
    await tx
      .update(qrCodes)
      .set({ status: "claim_pending", claimId: claim!.id, signupsUsed: sql`${qrCodes.signupsUsed} + 1` })
      .where(eq(qrCodes.id, card.id));
    await audit(tx, { actorId: user!.id, action: "claim.signup", target: `qr:${card.publicId}`, ip: ctx.ip, meta: { claimId: claim!.id } });
    return { kind: "created" };
  });
}

export async function requestSignup(
  token: string | null,
  fields: SignupFields & { turnstileToken: string },
  ctx: { ip: string; userAgent: string },
): Promise<SignupResult> {
  const limited = await consumeIp(signupLimits, ctx.ip);
  if (limited) return limited;
  if (!token || !(await findTicket(token))) return { kind: "no_ticket" };
  await countCircuit("signup");
  if (!(await verifyTurnstile(fields.turnstileToken, { ip: ctx.ip, action: "signup" }))) return { kind: "turnstile" };

  const valid = await validateSignup(fields);
  if (!valid.ok) return { kind: "invalid", error: valid.error };
  const s = valid.value;

  const perEmail = await signupLimits.email().consume(s.email);
  // The same Argon2id work on every path.
  const passwordHash = await hashPassword(s.password);
  if (!perEmail.allowed) {
    // Over the per-email limit: the same answer, nothing recorded (the ticket is still spent).
    await withSystem((tx) => tx.delete(claimTickets).where(eq(claimTickets.tokenHash, sha256(token))));
    return { kind: "accepted" };
  }

  let outcome: Outcome;
  try {
    outcome = await signupTransaction(token, s, passwordHash, ctx);
  } catch (error) {
    // The same new email signed up on another card at the same moment: this transaction rolled back
    // (the ticket is still there), and the retry takes the "email already has an account" path.
    if (!isUniqueViolation(error, "users_email_unique")) throw error;
    outcome = await signupTransaction(token, s, passwordHash, ctx);
  }

  switch (outcome.kind) {
    case "restart":
      notifyHeld(outcome.held);
      return { kind: "restart", error: outcome.error };
    case "existing":
      sendEmailLater("email_in_use", outcome.email, {});
      return { kind: "accepted" };
    case "created":
      alertOwners("owner_new_signup", { count: 1 });
      return { kind: "accepted" };
  }
}
