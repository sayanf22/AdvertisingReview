"use client";

import { api, ApiError, errorText } from "./api";

/**
 * Card → sign-up (email, password, name, phone) → owner approval → emailed approval code → sign in.
 * Cards have no card code: the owner checks each request (name, phone number, email) before approving.
 *
 * Every step runs on the server (docs/qr-claim-implementation-plan.md section 4): each request
 * re-checks the card state, the per-card limits below, per-IP limits and Turnstile, in one database
 * transaction. The numbers here are shown on screen only; the server enforces them.
 */

/** Sign-up requests allowed per card (only one can wait at a time). After this the card goes On hold. */
export const SIGNUPS_PER_CARD = 3;
/** Approval code: 6 digits, emailed at approval. */
export const APPROVAL_CODE_DAYS = 7;
export const APPROVAL_CODE_TRIES = 5;
/** A new approval code at most once a minute (and 5 per day). */
export const RESEND_SECONDS = 60;

export type SignupInput = { email: string; password: string; ownerName: string; businessName: string; phone: string };
/** Shown when the consent box isn't ticked (the server answers the same text). */
export const CONSENT_REQUIRED = "Please read and accept the Privacy Notice and Terms to continue.";

/** `closed`: the card can't take a request any more (being set up, on hold, limit reached). */
export type SignupResult = { ok: true } | { error: string; closed?: true; held?: true; turnstile?: true };

/**
 * The sign-up screen of a card in stock (POST /api/claim/signup). The answer is the same whether or not
 * the email already has an account. The business name may be empty (a personal page). Call it only
 * after the person ticked the consent box (Privacy Notice and Terms).
 */
export async function requestSignup(qrId: string, input: SignupInput & { turnstileToken: string }): Promise<SignupResult> {
  try {
    await api("/api/claim/signup", {
      method: "POST",
      body: {
        publicId: qrId,
        email: input.email,
        password: input.password,
        ownerName: input.ownerName,
        businessName: input.businessName.trim() ? input.businessName.trim() : null,
        phone: input.phone.trim(),
        turnstileToken: input.turnstileToken,
        // The screen sends the request only after the consent box is ticked.
        consent: true,
      },
    });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.status === 409) return { error: error.message, closed: true, ...(error.body.held === true ? { held: true as const } : {}) };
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
