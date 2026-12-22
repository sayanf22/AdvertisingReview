"use client";

import { findAccount, isEmail, normalizeEmail, readAccounts, seedAccounts, updateAccount } from "./accounts";
import { DEMO_PASSWORD, hashPassword, passwordProblem, randomToken, sha256, verifyPassword } from "./password";
import { startUserSession } from "./session";

/**
 * DEMO sign-in, forgot password and change password, run in the browser.
 * PRODUCTION: Better Auth `emailAndPassword` on the server (docs/qr-claim-implementation-plan.md section 6):
 * Argon2id hashes, `disableSignUp`, `requireEmailVerification` (the approval code verifies the email),
 * `revokeSessionsOnPasswordReset: true`, `resetPasswordTokenExpiresIn: 3600`, rate limits, Turnstile.
 */

const RESET_MINUTES = 60;

export type SignInResult =
  | { ok: true; email: string }
  | { error: string }
  | { state: "pending" | "blocked" | "needs-code"; email: string };

const GENERIC = "Email or password is incorrect.";

/**
 * One generic error for an unknown email, a wrong password and an account that has no password yet,
 * so the form can't be used to find accounts. The account state is shown only after the right password.
 */
export async function signIn(emailInput: string, password: string): Promise<SignInResult> {
  const email = normalizeEmail(emailInput);
  if (!isEmail(email) || !password) return { error: GENERIC };
  const acc = findAccount(email);
  const seeded = seedAccounts.some((s) => s.email === email);

  let ok = false;
  if (acc?.password) ok = await verifyPassword(password, acc.password);
  else {
    // Same work on every path, so response time doesn't reveal whether the email exists.
    await hashPassword(password);
    ok = !!acc && seeded && password === DEMO_PASSWORD;
  }
  if (!ok || !acc) return { error: GENERIC };
  if (acc.status === "pending") return { state: "pending", email };
  if (acc.status !== "approved") return { state: "blocked", email };
  if (acc.activation) return { state: "needs-code", email };
  startUserSession(email, acc.sessionVersion ?? 0);
  return { ok: true, email };
}

/**
 * Always answers the same. Only an activated account gets a reset link; the token is random
 * (32 bytes), only its SHA-256 is stored, it lasts 1 hour and works once.
 * Returns the link only so the demo can show it in place of the email.
 */
export async function requestPasswordReset(emailInput: string): Promise<{ demoLink?: string }> {
  const email = normalizeEmail(emailInput);
  const acc = isEmail(email) ? findAccount(email) : undefined;
  const token = randomToken();
  const tokenHash = await sha256(token);
  const canReset = !!acc && acc.status === "approved" && !acc.activation && (!!acc.password || seedAccounts.some((s) => s.email === email));
  if (!canReset) return {};
  updateAccount(email, { reset: { tokenHash, expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000).toISOString() } });
  return { demoLink: `/reset-password?token=${encodeURIComponent(token)}` };
}

async function accountForToken(token: string) {
  if (!token || token.length < 40) return undefined;
  const tokenHash = await sha256(token);
  const acc = readAccounts().find((a) => a.reset?.tokenHash === tokenHash);
  if (!acc?.reset || Date.parse(acc.reset.expiresAt) < Date.now()) return undefined;
  return acc;
}

export async function resetTokenValid(token: string) {
  return !!(await accountForToken(token));
}

/** Sets the new password, uses up the token and signs out every other device. */
export async function resetPassword(token: string, password: string): Promise<{ ok: true } | { error: string }> {
  const acc = await accountForToken(token);
  if (!acc) return { error: "This reset link has expired or was already used. Ask for a new one." };
  const problem = passwordProblem(password, { email: acc.email, name: acc.ownerName, business: acc.businessName });
  if (problem) return { error: problem };
  updateAccount(acc.email, { password: await hashPassword(password), reset: undefined, sessionVersion: (acc.sessionVersion ?? 0) + 1 });
  return { ok: true };
}

/** Needs the current password. Signs out other devices and keeps this one signed in. */
export async function changePassword(email: string, current: string, next: string): Promise<{ ok: true } | { error: string }> {
  const acc = findAccount(email);
  if (!acc) return { error: "Please sign in again." };
  const seeded = seedAccounts.some((s) => s.email === acc.email);
  const ok = acc.password ? await verifyPassword(current, acc.password) : seeded && current === DEMO_PASSWORD;
  if (!ok) return { error: "Your current password is incorrect." };
  const problem = passwordProblem(next, { email: acc.email, name: acc.ownerName, business: acc.businessName });
  if (problem) return { error: problem };
  if (current === next) return { error: "Choose a password you haven't used here." };
  const version = (acc.sessionVersion ?? 0) + 1;
  updateAccount(acc.email, { password: await hashPassword(next), reset: undefined, sessionVersion: version });
  startUserSession(acc.email, version);
  return { ok: true };
}
