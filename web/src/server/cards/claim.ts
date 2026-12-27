import { eq, sql } from "drizzle-orm";
import { audit } from "../audit";
import { hashPassword } from "../auth/argon2";
import { isEmail, normalizeEmail } from "../auth/email";
import { passwordRejection } from "../auth/password-policy";
import { hmac } from "../crypto";
import { withSystem } from "../db/context";
import { isUniqueViolation } from "../db/errors";
import { accounts, claims, qrCodes, users } from "../db/schema";
import { NOTICE_VERSION } from "@/lib/legal";
import { sendEmailLater } from "../email/queue";
import { LIMITS } from "../limits";
import { alertOwners } from "../owners";
import { limiter } from "../ratelimit";
import { countCircuit } from "../security-state";
import { verifyTurnstile } from "../turnstile";
import { signupLimitReached } from "./counters";
import { holdCard, HOLD_REASONS, notifyHeld, type HeldNotice } from "./hold";
import { lockCard } from "./lock";
import { assertMove, isReadyForSetup } from "./states";

/**
 * Card set-up (plan section 4 step 3, section 9; FEAT-0).
 *
 * Cards are normal printed cards: there is no card code and no sale step. Scanning a card that is In
 * stock opens the sign-up form, and the owner's approval, after checking the person's name, phone
 * number and email (for example by calling them), is the gate. Everything else stays:
 *
 * - Turnstile on every request, 5 per hour and 20 per day per network, 3 per email per day, and the
 *   global sign-up circuit;
 * - per card: one request waiting at a time (card `claim_pending`, unique index on open claims), and
 *   3 requests in total, then the card goes On hold until the owner releases it;
 * - a new email → pending user (Argon2id credential), claim, card `claim_pending`, owner emailed; an
 *   email that already has an account → nothing changes on the card except its request count, and that
 *   address is told. Both answer the same "waiting for approval", padded to at least 1.2 s.
 *
 * Texts are the ones the screens show (src/lib/claims.ts).
 */

export const TEXT = {
  notSettable: "This card can't be set up right now. Please contact the shop.",
  signupLimit: "This card has reached its sign-up limit. Please contact the shop.",
  email: "Enter a valid email address.",
  name: "Add your name.",
  business: "Check the business name, or leave it empty.",
  phone: "Enter your 10-digit mobile number.",
  tooMany: "Too many tries from this network. Please try again later.",
  consent: "Please read and accept the Privacy Notice and Terms to continue.",
} as const;

/** Every sign-up answer that could depend on the email takes at least this long. */
export const SIGNUP_MIN_MS = 1200;

const signupLimits = {
  ipHour: () => limiter("signup_ip_1h", LIMITS.signup.perIpHour),
  ipDay: () => limiter("signup_ip_1d", LIMITS.signup.perIpDay),
  email: () => limiter("signup_email_1d", LIMITS.signup.perEmailDay),
};

type Limited = { kind: "limited"; retryAfter: number };

/** Counts one request against both per-IP windows. */
async function consumeIp(ip: string): Promise<Limited | null> {
  const [hour, day] = await Promise.all([signupLimits.ipHour().consume(ip), signupLimits.ipDay().consume(ip)]);
  if (!hour.allowed) return { kind: "limited", retryAfter: hour.retryAfter };
  if (!day.allowed) return { kind: "limited", retryAfter: day.retryAfter };
  return null;
}

export type SignupFields = { email: string; password: string; ownerName: string; businessName?: string | null; phone: string };

/**
 * An Indian mobile number in E.164 (+91 and 10 digits starting 6–9). Spaces, dashes, dots and brackets
 * are dropped; a leading 0, 91 or +91 is accepted. `null` when it isn't one.
 */
export function normalizePhone(raw: string | null | undefined): string | null {
  const compact = (raw ?? "").replace(/[\s().-]/g, "");
  const digits = compact.replace(/^\+91/, "").replace(/^0(?=\d{10}$)/, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

type CleanSignup = { email: string; password: string; name: string; business: string | null; phone: string };

/** Field rules with the screen's messages, then the password policy (D8: local rules + breached check). */
export async function validateSignup(fields: SignupFields): Promise<{ ok: true; value: CleanSignup } | { ok: false; error: string }> {
  const email = normalizeEmail(fields.email);
  const name = fields.ownerName.trim();
  const business = (fields.businessName ?? "").trim();
  if (!isEmail(email)) return { ok: false, error: TEXT.email };
  if (name.length < 2 || name.length > 60) return { ok: false, error: TEXT.name };
  if (business !== "" && (business.length < 2 || business.length > 60)) return { ok: false, error: TEXT.business };
  const phone = normalizePhone(fields.phone);
  if (!phone) return { ok: false, error: TEXT.phone };
  const problem = await passwordRejection(fields.password, { email, name, business: business || null });
  if (problem) return { ok: false, error: problem };
  return { ok: true, value: { email, password: fields.password, name, business: business || null, phone } };
}

export type SignupResult =
  | Limited
  | { kind: "turnstile" }
  | { kind: "invalid"; error: string }
  | { kind: "refused"; error: string; held?: true }
  | { kind: "accepted" };

type Outcome = { kind: "created" } | { kind: "existing"; email: string } | { kind: "refused"; error: string; held?: HeldNotice };

async function signupTransaction(publicId: string, s: CleanSignup, passwordHash: string, ctx: { ip: string; userAgent: string }): Promise<Outcome> {
  return withSystem(async (tx): Promise<Outcome> => {
    // The card row lock and the state check let exactly one of two parallel sign-ups in.
    const card = await lockCard(tx, publicId);
    if (!card || !isReadyForSetup(card.status)) return { kind: "refused", error: TEXT.notSettable };
    if (signupLimitReached(card)) {
      const held = await holdCard(tx, card, HOLD_REASONS.signupLimit, { actorId: null, ip: ctx.ip });
      return { kind: "refused", error: TEXT.signupLimit, held };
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
      // The consent given on the form (route checked consent: true), recorded with the notice version
      // it was given for (DPDP Act s. 6(10): the Data Fiduciary must be able to prove notice and consent).
      .values({
        name: s.name,
        email: s.email,
        businessName: s.business,
        phone: s.phone,
        role: "user",
        status: "pending",
        emailVerified: false,
        consentVersion: NOTICE_VERSION,
        consentedAt: sql`now()`,
      })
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

/**
 * POST /api/claim/signup, after the route checked `consent: true` (the person accepted the Privacy
 * Notice and Terms). `publicId` is the scanned card (null when it isn't a well-formed id). An
 * unknown card and a card that can't take a request get the same answer.
 */
export async function requestSignup(
  publicId: string | null,
  fields: SignupFields & { turnstileToken: string; consent: true },
  ctx: { ip: string; userAgent: string },
): Promise<SignupResult> {
  const limited = await consumeIp(ctx.ip);
  if (limited) return limited;
  await countCircuit("signup");
  if (!(await verifyTurnstile(fields.turnstileToken, { ip: ctx.ip, action: "signup" }))) return { kind: "turnstile" };
  if (!publicId) return { kind: "refused", error: TEXT.notSettable };

  const valid = await validateSignup(fields);
  if (!valid.ok) return { kind: "invalid", error: valid.error };
  const s = valid.value;

  const perEmail = await signupLimits.email().consume(s.email);
  // The same Argon2id work on every path.
  const passwordHash = await hashPassword(s.password);
  // Over the per-email limit: the same answer, nothing recorded.
  if (!perEmail.allowed) return { kind: "accepted" };

  let outcome: Outcome;
  try {
    outcome = await signupTransaction(publicId, s, passwordHash, ctx);
  } catch (error) {
    // The same new email signed up on another card at the same moment: this transaction rolled back,
    // and the retry takes the "email already has an account" path.
    if (!isUniqueViolation(error, "users_email_unique")) throw error;
    outcome = await signupTransaction(publicId, s, passwordHash, ctx);
  }

  switch (outcome.kind) {
    case "refused":
      notifyHeld(outcome.held);
      return { kind: "refused", error: outcome.error, ...(outcome.held ? { held: true as const } : {}) };
    case "existing":
      sendEmailLater("email_in_use", outcome.email, {});
      return { kind: "accepted" };
    case "created":
      alertOwners("owner_new_signup", { count: 1 });
      return { kind: "accepted" };
  }
}
