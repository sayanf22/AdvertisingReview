"use client";

import { api, ApiError, errorText } from "./api";

/**
 * Card → card code → sign-up (email + password) → owner approval → emailed approval code → sign in.
 *
 * Every step runs on the server (docs/qr-claim-implementation-plan.md section 4): each request
 * re-checks the card state, the per-card limits below, per-IP limits and Turnstile, in one database
 * transaction. The numbers here are shown on screen only; the server enforces them.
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
/** A new approval code at most once a minute (and 5 per day). */
export const RESEND_SECONDS = 60;

/** The server's text when a card used up its sign-ups (the card is then On hold). */
const SIGNUP_LIMIT = "This card has reached its sign-up limit. Please contact the shop.";

export type CardCheck =
  | { ok: true }
  | { error: string; lockedFor?: number; held?: true; turnstile?: true; retryAfter?: number };

/**
 * Step 1: the card code printed on the back of the card (POST /api/claim/code, Turnstile on every
 * try). The right code sets a 30-minute HttpOnly claim ticket cookie for this card. 5 wrong tries lock
 * the card for 30 minutes, 10 in total put it On hold. Answers never say how close a guess was.
 */
export async function checkCardCode(qrId: string, code: string, turnstileToken: string): Promise<CardCheck> {
  try {
    await api("/api/claim/code", { method: "POST", body: { publicId: qrId, code, turnstileToken } });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    const b = error.body;
    return {
      error: error.message,
      ...(typeof b.lockedFor === "number" && b.lockedFor > 0 ? { lockedFor: b.lockedFor } : {}),
      ...(b.held === true ? { held: true as const } : {}),
      ...(error.code === "turnstile_required" ? { turnstile: true as const } : {}),
      ...(error.retryAfter ? { retryAfter: error.retryAfter } : {}),
    };
  }
}

export type SignupInput = { email: string; password: string; ownerName: string; businessName: string; phone?: string };
export type SignupResult = { ok: true } | { error: string; restart?: true; held?: true; turnstile?: true };

/**
 * Step 2: the sign-up screen (POST /api/claim/signup), allowed only with the claim ticket from the
 * right card code. The answer is the same whether or not the email already has an account.
 */
export async function requestSignup(input: SignupInput & { turnstileToken: string }): Promise<SignupResult> {
  try {
    await api("/api/claim/signup", {
      method: "POST",
      body: {
        email: input.email,
        password: input.password,
        ownerName: input.ownerName,
        businessName: input.businessName,
        phone: input.phone?.trim() ? input.phone.trim() : null,
        turnstileToken: input.turnstileToken,
      },
    });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.body.restart === true) {
      return { error: error.message, restart: true, ...(error.message === SIGNUP_LIMIT ? { held: true as const } : {}) };
    }
    return { error: error.message, ...(error.code === "turnstile_required" ? { turnstile: true as const } : {}) };
  }
}

export type CodeResult = { ok: true; email: string } | { error: string; dead?: boolean };

/**
 * Step 4: after the right password, the 6-digit approval code (POST /api/auth/verify-approval with the
 * short pending-verification cookie). Right code: the card is bound to the account for good and the
 * server starts the full session.
 */
export async function verifyApprovalCode(code: string): Promise<CodeResult> {
  try {
    const r = await api<{ ok: true; email: string }>("/api/auth/verify-approval", { method: "POST", body: { code } });
    return { ok: true, email: r.email };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    return { error: error.message, ...(error.body.dead === true ? { dead: true } : {}) };
  }
}

/** A new approval code, at most once a minute and 5 a day (needs the right password first). */
export async function resendByUser(): Promise<{ ok: true; waitFor: number } | { error: string; waitFor: number }> {
  try {
    const r = await api<{ ok: true; waitFor: number }>("/api/auth/resend-approval", { method: "POST", body: {} });
    return { ok: true, waitFor: r.waitFor };
  } catch (error) {
    const waitFor = error instanceof ApiError && typeof error.body.waitFor === "number" ? error.body.waitFor : 0;
    return { error: errorText(error), waitFor };
  }
}
