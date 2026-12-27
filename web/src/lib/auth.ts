"use client";

import { api, ApiError, errorText } from "./api";

/**
 * Sign-in, password reset and sign-out against Better Auth on the server
 * (docs/qr-claim-implementation-plan.md section 6, src/server/auth). Passwords are checked and hashed
 * only on the server (Argon2id); sessions are HttpOnly cookies set by the server.
 */

export type SignInResult =
  | { ok: true; email: string }
  | { error: string; turnstile?: true; retryAfter?: number }
  | { state: "pending" | "blocked" | "needs-code"; email: string };

const GENERIC = "Email or password is incorrect.";
const RESET_EXPIRED = "This reset link has expired or was already used. Ask for a new one.";

/**
 * POST /api/auth/sign-in/account. One generic error for an unknown email and a wrong password; the
 * account state (waiting, paused, approval code needed) only after the right password. The server asks
 * for the robot check after 3 failures and pauses sign-in after 5 (per email and per network).
 */
export async function signIn(email: string, password: string, turnstileToken?: string): Promise<SignInResult> {
  try {
    return await api<SignInResult>("/api/auth/sign-in/account", {
      method: "POST",
      body: { email, password, ...(turnstileToken ? { turnstileToken } : {}) },
    });
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.code === "turnstile_required") return { error: error.message, turnstile: true };
    if (error.status === 429) return { error: error.message, retryAfter: error.retryAfter };
    return { error: error.status === 401 ? GENERIC : error.message };
  }
}

/**
 * POST /api/auth/request-password-reset with the robot check. Always the same answer; only an
 * activated account gets an email (1 hour, single use).
 */
export async function requestPasswordReset(email: string, turnstileToken: string): Promise<{ ok: true } | { error: string; turnstile?: true }> {
  try {
    await api("/api/auth/request-password-reset", { method: "POST", body: { email }, headers: { "x-turnstile-token": turnstileToken } });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.code === "turnstile_required") return { error: error.message, turnstile: true };
    return { error: errorText(error) };
  }
}

/** Does the reset link still work? Does not use it up. */
export async function resetTokenValid(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const r = await api<{ valid: boolean }>("/api/auth/reset-token-valid", { method: "POST", body: { token } });
    return r.valid === true;
  } catch {
    return false;
  }
}

/** Sets the new password, uses up the link and signs out every device. */
export async function resetPassword(token: string, password: string): Promise<{ ok: true } | { error: string }> {
  try {
    await api("/api/auth/reset-password", { method: "POST", body: { token, newPassword: password } });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.code === "INVALID_TOKEN") return { error: RESET_EXPIRED };
    return { error: errorText(error) };
  }
}

/** Needs the current password. Signs out other devices and keeps this one signed in. */
export async function changePassword(current: string, next: string): Promise<{ ok: true } | { error: string }> {
  try {
    await api("/api/auth/change-password", { method: "POST", body: { currentPassword: current, newPassword: next } });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.code === "INVALID_PASSWORD") return { error: "Your current password is incorrect." };
    if (error instanceof ApiError && error.status === 401) return { error: "Please sign in again." };
    return { error: errorText(error) };
  }
}

/** Ends this session on the server and clears its cookie. */
export async function signOut() {
  await api("/api/auth/sign-out", { method: "POST", body: {} }).catch(() => undefined);
}

/** The current session's role, if any (also clears a stale session cookie on the server's answer). */
export async function currentRole(): Promise<"user" | "owner" | "staff" | null> {
  try {
    const s = await api<{ user?: { role?: string } } | null>("/api/auth/get-session");
    const role = s?.user?.role;
    return role === "user" || role === "owner" || role === "staff" ? role : null;
  } catch {
    return null;
  }
}

/* ---------- Owner console sign-in (password + authenticator code or passkey) ---------- */

export type OwnerSignIn = { ok: true } | { error: string; turnstile?: true; retryAfter?: number };

/** Password step (POST /api/auth/sign-in/email with the robot check). Always ends in a second factor. */
export async function ownerSignIn(email: string, password: string, turnstileToken: string): Promise<OwnerSignIn> {
  try {
    const r = await api<{ twoFactorRedirect?: boolean }>("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password },
      headers: { "x-turnstile-token": turnstileToken },
    });
    if (!r?.twoFactorRedirect) return { error: GENERIC };
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.code === "turnstile_required") return { error: error.message, turnstile: true };
    if (error.status === 429) return { error: error.message, retryAfter: error.retryAfter };
    return { error: error.status === 401 ? GENERIC : error.message };
  }
}

/** Second step without the phone: one of the backup codes (xxxxx-xxxxx), each works once. */
export async function ownerVerifyBackupCode(code: string): Promise<{ ok: true } | { error: string; locked?: boolean; restart?: boolean }> {
  try {
    await api("/api/auth/two-factor/verify-backup-code", { method: "POST", body: { code } });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.status === 429) return { error: error.message, locked: true };
    if (error.code === "INVALID_TWO_FACTOR_COOKIE") return { error: "Please sign in again.", restart: true };
    return { error: "That backup code isn't right, or it was already used." };
  }
}
/** Second step: the code from the authenticator app. */
export async function ownerVerifyTotp(code: string): Promise<{ ok: true } | { error: string; locked?: boolean; restart?: boolean }> {
  try {
    await api("/api/auth/two-factor/verify-totp", { method: "POST", body: { code } });
    return { ok: true };
  } catch (error) {
    if (!(error instanceof ApiError)) return { error: errorText(error) };
    if (error.status === 429) return { error: error.message, locked: true };
    if (error.code === "INVALID_TWO_FACTOR_COOKIE") return { error: "Please sign in again.", restart: true };
    return { error: "Wrong code." };
  }
}
