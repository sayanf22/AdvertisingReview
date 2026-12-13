"use client";

import { findAccount, isEmail, normalizeEmail, today, updateAccount, upsertAccount } from "./accounts";
import { readOverrides, setCodeState } from "./admin-store";
import { getCode, newSetupCode, normalizeCode, SETUP_LENGTH } from "./codes";
import { hashPassword, passwordProblem } from "./password";
import type { Account } from "./types";

/**
 * QR claim → owner approval → emailed setup code → activation.
 * DEMO: runs in the browser on localStorage. Production: the same steps as server handlers
 * (docs/qr-claim-implementation-plan.md section 4), each re-checking session, state and limits.
 */

export const SETUP_CODE_DAYS = 7;
export const SETUP_CODE_TRIES = 5;

/** Current state of a QR, including demo changes made in this browser. */
export function qrState(qrId: string) {
  const base = getCode(qrId);
  if (!base) return undefined;
  if (base.status === "active") return "active" as const;
  return readOverrides()[base.id]?.status ?? base.status;
}

/** The buyer email staff recorded at the sale. */
export function soldTo(qrId: string) {
  const base = getCode(qrId);
  if (!base) return undefined;
  return readOverrides()[base.id]?.soldTo ?? base.soldTo;
}

export type ClaimInput = { email: string; ownerName: string; businessName: string; phone?: string };

/**
 * Step 1: someone who scanned a sold QR asks to link it. The answer is the same whether or not the
 * email already has an account (no enumeration). The QR is reserved while the request waits.
 */
export function requestClaim(qrId: string, input: ClaimInput): { ok: true } | { error: string } {
  const email = normalizeEmail(input.email);
  const ownerName = input.ownerName.trim().slice(0, 60);
  const businessName = input.businessName.trim().slice(0, 60);
  const phone = input.phone?.trim() || undefined;
  if (!isEmail(email)) return { error: "Enter a valid email address." };
  if (ownerName.length < 2 || businessName.length < 2) return { error: "Add your name and business name." };
  if (phone && !/^\+?[\d\s-]{8,16}$/.test(phone)) return { error: "Check the phone number." };
  if (qrState(qrId) !== "sold") return { error: "This QR can't be set up right now. Please contact the shop." };

  // The QR only accepts a request from the email given at the counter. Anyone else gets the same
  // "request sent" screen, nothing is recorded on the QR, and the owner is alerted (production).
  // So someone who saw or photographed the card can neither claim it nor block the real buyer.
  if (soldTo(qrId) !== email) return { ok: true };

  const acc = findAccount(email);
  if (!acc) {
    upsertAccount({ email, ownerName, businessName, phone, claimQrId: qrId, status: "pending", source: "request", createdAt: today() });
  } else if (!acc.qrId && !acc.claimQrId && acc.status === "approved") {
    // Existing login without a QR (for example created by the owner): a link request, also approved by the owner.
    updateAccount(email, { claimQrId: qrId });
  } else {
    // Already has a QR, already waiting, suspended or rejected: same answer on screen, nothing is recorded
    // and the QR stays Sold for its real buyer. Production also logs it for the owner.
    return { ok: true };
  }
  setCodeState(qrId, "claim_pending", { accountEmail: email }, "sold");
  return { ok: true };
}

/** Accounts the owner still has to decide on: new sign-ups and link requests. */
export const needsDecision = (a: Account) => a.status === "pending" || (a.status === "approved" && !!a.claimQrId && !a.activation);

/** Step 2 (owner): approve and email a fresh setup code. Returns the code only so the demo can show it. */
export function approveClaim(email: string) {
  const acc = findAccount(email);
  if (!acc) return undefined;
  const code = newSetupCode();
  const expiresAt = new Date(Date.now() + SETUP_CODE_DAYS * 864e5).toISOString();
  updateAccount(email, { status: "approved", activation: { code, expiresAt, tries: 0 } });
  if (acc.claimQrId) setCodeState(acc.claimQrId, "approved", { accountEmail: email });
  return code;
}

/** Owner: send a new code (old one stops working). */
export const resendSetupCode = approveClaim;

/** Owner: reject. `hold` keeps the QR on hold (fraud); otherwise it goes back to Sold for the real buyer. */
export function rejectClaim(email: string, hold = false) {
  const acc = findAccount(email);
  if (!acc) return;
  const qr = acc.claimQrId;
  if (acc.status === "pending") updateAccount(email, { status: "rejected", claimQrId: undefined, activation: undefined });
  else updateAccount(email, { claimQrId: undefined, activation: undefined });
  if (qr) setCodeState(qr, hold ? "held" : "sold", { accountEmail: undefined });
}

export type CodeCheck = { ok: true; email: string; name: string; business: string } | { error: string; dead?: boolean };

/**
 * Step 3a: the requester enters the emailed setup code. One generic error for wrong email, wrong code
 * or no approval, so the form can't be used to find accounts. 5 tries, then the code is dead.
 * The code is not used up here; it is used up together with the new password (step 3b), so a
 * closed tab never leaves a half-activated account. Production: a right code returns a 15-minute,
 * HttpOnly activation ticket bound to this claim instead of keeping the code in the page.
 */
export function checkSetupCode(emailInput: string, codeInput: string): CodeCheck {
  const email = normalizeEmail(emailInput);
  const code = normalizeCode(codeInput).slice(0, SETUP_LENGTH);
  const generic = { error: "That email and setup code don't match." };
  const acc = findAccount(email);
  const act = acc?.activation;
  if (!acc || !act || acc.status !== "approved") return generic;
  if (act.tries >= SETUP_CODE_TRIES || Date.parse(act.expiresAt) < Date.now()) return { error: "This setup code has expired. Ask the shop to send a new one.", dead: true };
  if (code !== act.code) {
    const tries = act.tries + 1;
    updateAccount(email, { activation: { ...act, tries } });
    return tries >= SETUP_CODE_TRIES ? { error: "Too many wrong tries. Ask the shop to send a new code.", dead: true } : { error: `${generic.error} ${SETUP_CODE_TRIES - tries} tries left.` };
  }
  return { ok: true, email, name: acc.ownerName, business: acc.businessName };
}

/**
 * Step 3b: set the password. Checks the code again, then in one step: stores the password hash,
 * uses up the code, binds the QR for good and starts a fresh session version.
 */
export async function completeActivation(emailInput: string, codeInput: string, password: string): Promise<{ ok: true; email: string; version: number } | { error: string }> {
  const check = checkSetupCode(emailInput, codeInput);
  if (!("ok" in check)) return check;
  const problem = passwordProblem(password, { email: check.email, name: check.name, business: check.business });
  if (problem) return { error: problem };
  const acc = findAccount(check.email)!;
  const hash = await hashPassword(password);
  const qrId = acc.claimQrId ?? acc.qrId;
  const version = (acc.sessionVersion ?? 0) + 1;
  updateAccount(check.email, { activation: undefined, claimQrId: undefined, qrId, password: hash, activatedAt: new Date().toISOString(), sessionVersion: version });
  // Permanent binding. Production: one transaction, database trigger, audit log.
  if (qrId) setCodeState(qrId, "active", { accountEmail: check.email });
  return { ok: true, email: check.email, version };
}

/** True when the account was approved but the emailed setup code was not entered yet. */
export const awaitingSetupCode = (a?: Account) => !!a && a.status === "approved" && !!a.activation;
