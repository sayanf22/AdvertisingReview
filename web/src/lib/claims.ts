"use client";

import { findAccount, isEmail, normalizeEmail, readAccounts, removeAccount, today, updateAccount, upsertAccount } from "./accounts";
import { readGuard, readOverrides, setCodeState, writeGuard } from "./admin-store";
import { CARD_CODE_LENGTH, getCode, newApprovalCode, normalizeCode } from "./codes";
import { loadPublished } from "./draft";
import { hashPassword, passwordProblem } from "./password";
import type { Account } from "./types";

/**
 * Card → card code → sign-up (email + password) → owner approval → emailed approval code → sign in.
 *
 * DEMO: runs in the browser on localStorage, so a technical user could edit it. Production: the same
 * steps as server handlers (docs/qr-claim-implementation-plan.md section 4), each re-checking the
 * card state, the limits below, per-IP limits and Turnstile, in one database transaction.
 */

/** Wrong card codes allowed per card before a 30-minute lock. */
export const CODE_TRIES = 5;
export const LOCK_MINUTES = 30;
/** Wrong card codes in total before the card goes On hold for the owner. */
export const CODE_FAILS_TO_HOLD = 10;
/** Sign-up requests allowed per card (only one can wait at a time). After this the card goes On hold. */
export const SIGNUPS_PER_CARD = 3;
/** Approval code: 6 digits, emailed at approval. */
export const APPROVAL_CODE_DAYS = 7;
export const APPROVAL_CODE_TRIES = 5;
/** User can ask for a new approval code once a minute (production also 5 per day). */
export const RESEND_SECONDS = 60;

/** Current state of a card, including demo changes made in this browser. */
export function qrState(qrId: string) {
  const base = getCode(qrId);
  if (!base) return undefined;
  if (base.status === "active") return "active" as const;
  return readOverrides()[base.id]?.status ?? base.status;
}

/** DEMO ONLY: the code printed on the card, so the demo can be tried without a physical card. */
export const demoCardCode = (qrId: string) => getCode(qrId)?.cardCode;

/** Lock and limit info for the card-code screen. */
export function cardLimits(qrId: string) {
  const g = readGuard(qrId);
  const lockedFor = g.lockedUntil ? Math.max(0, Math.ceil((g.lockedUntil - Date.now()) / 1000)) : 0;
  return { lockedFor, triesLeft: CODE_TRIES - g.fails, signupsLeft: SIGNUPS_PER_CARD - g.requests };
}

export type CardCheck = { ok: true } | { error: string; lockedFor?: number; held?: true };

/**
 * Step 1: the card code printed on the back of the card. 5 wrong tries lock the card for 30 minutes,
 * 10 wrong tries in total put it On hold for the owner. Responses never say how close a guess was.
 */
export function checkCardCode(qrId: string, input: string): CardCheck {
  const base = getCode(qrId);
  if (!base || qrState(qrId) !== "sold") return { error: "This card can't be set up right now. Please contact the shop." };
  let g = readGuard(qrId);
  if (g.lockedUntil && g.lockedUntil > Date.now()) return { error: "Too many wrong codes. This card is locked for a while.", lockedFor: cardLimits(qrId).lockedFor };
  if (g.lockedUntil) g = { ...g, fails: 0, lockedUntil: undefined };
  if (g.requests >= SIGNUPS_PER_CARD) return holdCard(qrId, g, "This card has reached its sign-up limit. Please contact the shop.");

  const code = normalizeCode(input).slice(0, CARD_CODE_LENGTH);
  if (code.length === CARD_CODE_LENGTH && code === base.cardCode) {
    writeGuard(qrId, { ...g, fails: 0 });
    return { ok: true };
  }
  const fails = g.fails + 1;
  const total = g.total + 1;
  if (total >= CODE_FAILS_TO_HOLD) return holdCard(qrId, { ...g, fails, total }, "Too many wrong codes. This card is on hold. Please contact the shop.");
  if (fails >= CODE_TRIES) {
    writeGuard(qrId, { ...g, fails, total, lockedUntil: Date.now() + LOCK_MINUTES * 60_000 });
    return { error: "Too many wrong codes. This card is locked for a while.", lockedFor: LOCK_MINUTES * 60 };
  }
  writeGuard(qrId, { ...g, fails, total });
  return { error: `That code doesn't match this card. ${CODE_TRIES - fails} tries left.` };
}

function holdCard(qrId: string, g: ReturnType<typeof readGuard>, error: string): CardCheck {
  writeGuard(qrId, g);
  setCodeState(qrId, "held", {}, "sold");
  return { error, held: true };
}

export type SignupInput = { email: string; password: string; ownerName: string; businessName: string; phone?: string };

/**
 * Step 2: the sign-up screen, reached only with the right card code. Checks the code again, then
 * sends the request to the owner and reserves the card (one waiting request per card, 3 per card in total).
 * The answer is the same whether or not the email already has an account (no enumeration); an
 * existing email changes nothing (production emails that address instead).
 */
export async function requestSignup(qrId: string, cardCode: string, input: SignupInput): Promise<{ ok: true } | { error: string; restart?: true }> {
  const email = normalizeEmail(input.email);
  const ownerName = input.ownerName.trim().slice(0, 60);
  const businessName = input.businessName.trim().slice(0, 60);
  const phone = input.phone?.trim() || undefined;
  if (!isEmail(email) || email.length > 120) return { error: "Enter a valid email address." };
  if (ownerName.length < 2 || businessName.length < 2) return { error: "Add your name and business name." };
  if (phone && !/^\+?[\d\s-]{8,16}$/.test(phone)) return { error: "Check the phone number." };
  const problem = passwordProblem(input.password, { email, name: ownerName, business: businessName });
  if (problem) return { error: problem };

  // The card code is checked again on submit: the sign-up screen alone proves nothing.
  const base = getCode(qrId);
  const g = readGuard(qrId);
  if (!base || qrState(qrId) !== "sold" || normalizeCode(cardCode) !== base.cardCode) return { error: "This card can't be set up right now. Start again from the card.", restart: true };
  if (g.requests >= SIGNUPS_PER_CARD) {
    holdCard(qrId, g, "");
    return { error: "This card has reached its sign-up limit. Please contact the shop.", restart: true };
  }

  const hash = await hashPassword(input.password); // same work on every path, so timing doesn't reveal existing emails
  writeGuard(qrId, { ...g, requests: g.requests + 1 });
  if (findAccount(email)) return { ok: true };
  upsertAccount({ email, ownerName, businessName, phone, claimQrId: qrId, password: hash, status: "pending", source: "request", createdAt: today() });
  setCodeState(qrId, "claim_pending", { accountEmail: email }, "sold");
  return { ok: true };
}

/** Sign-ups the owner still has to decide on. */
export const needsDecision = (a: Account) => a.status === "pending";

/** How many sign-ups a card has used, for the owner's review screen. */
export const signupsUsed = (qrId: string) => readGuard(qrId).requests;

function issueCode(email: string) {
  const code = newApprovalCode();
  const now = Date.now();
  updateAccount(email, { activation: { code, expiresAt: new Date(now + APPROVAL_CODE_DAYS * 864e5).toISOString(), tries: 0, sentAt: new Date(now).toISOString() } });
  return code;
}

/**
 * Step 3 (owner): approve. Emails a 6-digit approval code. Returns the code only so the demo can
 * show it; production never shows it to the owner. Production also needs a fresh authenticator code.
 */
export function approveClaim(email: string) {
  const acc = findAccount(email);
  if (!acc || acc.status !== "pending") return undefined;
  updateAccount(email, { status: "approved" });
  if (acc.claimQrId) setCodeState(acc.claimQrId, "approved", { accountEmail: email });
  return issueCode(email);
}

/** Owner: email a new approval code (the old one stops working). */
export function resendByOwner(email: string) {
  const acc = findAccount(email);
  return acc?.status === "approved" && acc.activation ? issueCode(email) : undefined;
}

/** User (signed in with the right password): ask for a new code, at most once a minute. */
export function resendByUser(email: string): { ok: true; waitFor: number; demoCode?: string } | { error: string; waitFor: number } {
  const acc = findAccount(email);
  if (!acc?.activation) return { error: "Please sign in again.", waitFor: 0 };
  const since = (Date.now() - Date.parse(acc.activation.sentAt)) / 1000;
  if (since < RESEND_SECONDS) return { error: "Please wait a moment before asking again.", waitFor: Math.ceil(RESEND_SECONDS - since) };
  return { ok: true, waitFor: RESEND_SECONDS, demoCode: issueCode(email) };
}

/**
 * Owner: reject. The sign-up is deleted so the real buyer can sign up again from the card (it still
 * counts toward the card's limit). `hold` keeps the card On hold (suspected fraud).
 */
export function rejectClaim(email: string, hold = false) {
  const acc = findAccount(email);
  if (!acc || acc.status !== "pending") return;
  const qr = acc.claimQrId;
  if (hold) updateAccount(email, { status: "rejected", claimQrId: undefined, password: undefined });
  else removeAccount(email);
  if (!qr) return;
  const limitReached = readGuard(qr).requests >= SIGNUPS_PER_CARD;
  setCodeState(qr, hold || limitReached ? "held" : "sold", { accountEmail: undefined });
}

export type CodeResult = { ok: true; email: string; version: number } | { error: string; dead?: boolean };

/**
 * Step 4: after signing in with the right password, the user enters the 6-digit approval code.
 * Needs both the password and the inbox, so neither alone can activate an account.
 * Right code: the code is used up, the email counts as verified, the card is bound for good,
 * and every older session stops working.
 */
export function verifyApprovalCode(emailInput: string, input: string): CodeResult {
  const email = normalizeEmail(emailInput);
  const acc = findAccount(email);
  const act = acc?.activation;
  if (!acc || !act || acc.status !== "approved") return { error: "Please sign in again." };
  if (act.tries >= APPROVAL_CODE_TRIES || Date.parse(act.expiresAt) < Date.now()) return { error: "This code has expired. Send a new one.", dead: true };
  if (input.replace(/\D/g, "") !== act.code) {
    const tries = act.tries + 1;
    updateAccount(email, { activation: { ...act, tries } });
    return tries >= APPROVAL_CODE_TRIES ? { error: "Too many wrong tries. Send a new code.", dead: true } : { error: `That code isn't right. ${APPROVAL_CODE_TRIES - tries} tries left.` };
  }
  const qrId = acc.claimQrId ?? acc.qrId;
  const version = (acc.sessionVersion ?? 0) + 1;
  updateAccount(email, { activation: undefined, claimQrId: undefined, qrId, activatedAt: new Date().toISOString(), sessionVersion: version });
  // Permanent binding. Production: one transaction, database trigger, audit log.
  if (qrId) setCodeState(qrId, "active", { accountEmail: email });
  return { ok: true, email, version };
}

/** Approved, but the emailed approval code hasn't been entered yet. */
export const awaitingApprovalCode = (a?: Account) => !!a && a.status === "approved" && !!a.activation;

/**
 * What a scan of an active card opens (demo). Production: /q/{id} answers 302 to /p/{slug} from the
 * database, or a "Coming soon" screen with the business name while nothing is published.
 */
export function cardDestination(qrId: string): { slug?: string; business?: string } {
  const email = readOverrides()[getCode(qrId)?.id ?? ""]?.accountEmail;
  const acc = email ? findAccount(email) : readAccounts().find((a) => a.qrId === qrId);
  if (!acc) return {};
  return { slug: loadPublished(acc.email) ? acc.businessSlug : undefined, business: acc.businessName };
}
