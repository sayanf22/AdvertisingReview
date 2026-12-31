import type { GenericEndpointContext } from "better-auth";
import { APIError, BASE_ERROR_CODES } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { TWO_FACTOR_ERROR_CODES } from "better-auth/plugins/two-factor";
import { and, eq, gt, sql } from "drizzle-orm";
import { OWNER_BASE } from "@/lib/brand";
import { audit } from "../audit";
import { config } from "../config";
import { hmac } from "../crypto";
import { withSystem } from "../db/context";
import { auditLog, verifications } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { clientIp } from "../http/ip";
import { LIMITS } from "../limits";
import { log } from "../log";
import { limiter } from "../ratelimit";
import { TURNSTILE_HEADER, verifyTurnstile } from "../turnstile";
import { canResetPassword, findAccountById, findCredentialByEmail } from "./accounts";
import { TURNSTILE_REQUIRED } from "./card-auth-plugin";
import { deviceLabel } from "./device";
import { isEmail, normalizeEmail } from "./email";
import { passwordRejection } from "./password-policy";
import { deleteSessionById, isStaffRole, loadSessionFacts, sessionVerdict, touchSession } from "./session-policy";
import {
  claimTotpStep,
  countSecondFactorFailure,
  hasFreshStepUp,
  loadTotpSecret,
  matchTotpStep,
  SECOND_FACTOR_LOCKED,
  secondFactorLock,
  STEP_UP_REQUIRED,
} from "./step-up";

/**
 * Better Auth hooks (plan.md B3, D7, D10, D21, D23).
 *
 * before:
 *   /sign-in/email            owner console only: Turnstile, 5 failures/15 min per IP, 10/h per account
 *                             (then 1-hour lock + email). Any other account gets the generic error.
 *   /request-password-reset   Turnstile, 10/h per IP; over 3/h per email: same answer, nothing sent.
 *   /reset-password           password policy (D8) for the token's account, 5 rejected tries per link.
 *   /change-password          5 wrong current passwords/15 min per account (then 429), password policy
 *                             (D8), not the current password, other sessions revoked.
 *   /two-factor/verify-*      5/15 min per IP; 10 wrong codes/h per account, shared with step-up (then a
 *                             1-hour lock + email); no "trust this device"; TOTP steps never reused.
 *   /passkey/*register*       owner with a fresh step-up only.
 *   session endpoints         idle timeout and account status (same rules as our session wrapper).
 * after:
 *   counts failed owner logins and wrong two-factor codes per account (two-factor attempts per IP
 *   are counted in the before hook and given back when the code is accepted);
 *   emails "password changed".
 *
 * Session create guard (databaseHooks): a user session only through cardAuth paths and only for an
 * activated account; an owner/staff session only with two-factor on and through the two-factor or
 * passkey paths; owner sessions last 2 hours.
 */

type HookCtx = GenericEndpointContext;

const headersOf = (ctx: { headers?: Headers; request?: Request }) => ctx.headers ?? ctx.request?.headers ?? new Headers();
/** What the endpoint answered (after-hooks): a JSON body or an APIError. Not in Better Auth's types. */
const returnedOf = (ctx: HookCtx): unknown => (ctx.context as { returned?: unknown }).returned;

const ownerLimits = {
  ip: () => limiter("owner_login_ip", LIMITS.ownerLogin.failuresPerIp),
  account: () => limiter("owner_login_account", LIMITS.ownerLogin.failuresPerAccount),
  twoFactorIp: () => limiter("owner_2fa_ip", LIMITS.ownerLogin.twoFactorPerIp),
};
const forgotLimits = {
  email: () => limiter("forgot_email", LIMITS.password.forgotPerEmailHour),
  ip: () => limiter("forgot_ip", LIMITS.password.forgotPerIpHour),
};
const resetTriesLimit = () => limiter("reset_token_tries", LIMITS.password.resetTriesPerToken);
/** Change password: counted per account before Better Auth checks the current password. */
const changePasswordLimit = () => limiter("change_password_user", LIMITS.password.changeWrongPerUser);

const FORGOT_OK = { status: true, message: "If this email exists in our system, check your email for the reset link" };
const SAME_PASSWORD = "Choose a password you haven't used here.";
const RESET_EXPIRED = "This reset link has expired or was already used. Ask for a new one.";

function tooMany(retryAfter: number, message = "Too many attempts. Please wait a moment and try again.") {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  return new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_REQUESTS", message, retryAfter: seconds }, { "Retry-After": String(seconds) });
}

const rejectPassword = (message: string) => new APIError("BAD_REQUEST", { code: "PASSWORD_REJECTED", message });
const invalidCredentials = () => APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);

async function requireTurnstile(ctx: HookCtx, action: "owner_sign_in" | "forgot_password") {
  const headers = headersOf(ctx);
  if (!(await verifyTurnstile(headers.get(TURNSTILE_HEADER), { ip: clientIp(headers), action }))) {
    throw new APIError("BAD_REQUEST", { code: TURNSTILE_REQUIRED.code, message: TURNSTILE_REQUIRED.error });
  }
}

const bodyField = (ctx: HookCtx, field: string): unknown =>
  ctx.body && typeof ctx.body === "object" ? (ctx.body as Record<string, unknown>)[field] : undefined;
const bodyString = (ctx: HookCtx, field: string) => {
  const value = bodyField(ctx, field);
  return typeof value === "string" ? value : "";
};

/* ----------------------------------------------------------------------------------------------- */
/* Owner sign-in                                                                                    */
/* ----------------------------------------------------------------------------------------------- */

async function countOwnerFailure(email: string, ip: string) {
  const [, account] = await Promise.all([ownerLimits.ip().consume(ip), ownerLimits.account().consume(email)]);
  if (account.consumed === LIMITS.ownerLogin.failuresPerAccount.points) {
    await ownerLimits.account().block(email, LIMITS.ownerLogin.lockSeconds);
    const owner = await findCredentialByEmail(email);
    if (owner && isStaffRole(owner.role)) {
      sendEmailLater("account_locked", owner.email, { minutes: Math.round(LIMITS.ownerLogin.lockSeconds / 60) });
    }
  }
}

async function beforeOwnerSignIn(ctx: HookCtx) {
  const headers = headersOf(ctx);
  const ip = clientIp(headers);
  const email = normalizeEmail(bodyString(ctx, "email"));
  const password = bodyString(ctx, "password");

  const ipOver = await ownerLimits.ip().isOver(ip);
  if (ipOver.over) throw tooMany(ipOver.retryAfter);
  const lock = await ownerLimits.account().isOver(email);
  if (lock.over) throw tooMany(lock.retryAfter, "Too many failed sign-ins. This account is locked for a while.");
  await requireTurnstile(ctx, "owner_sign_in");

  // Only owner/staff accounts may use this endpoint. Everyone else gets the same answer as a wrong
  // password, after the same amount of hashing work.
  const account = isEmail(email) ? await findCredentialByEmail(email) : null;
  if (!account || !isStaffRole(account.role) || account.status !== "approved" || !account.twoFactorEnabled) {
    await ctx.context.password.hash(password || "-");
    await countOwnerFailure(email, ip);
    throw invalidCredentials();
  }
}

async function afterOwnerSignIn(ctx: HookCtx) {
  const returned = returnedOf(ctx);
  if (isAPIError(returned) && returned.statusCode === 401) {
    await countOwnerFailure(normalizeEmail(bodyString(ctx, "email")), clientIp(headersOf(ctx)));
  }
}

/* ----------------------------------------------------------------------------------------------- */
/* Two-factor                                                                                       */
/* ----------------------------------------------------------------------------------------------- */

/** The user waiting for their second factor (from Better Auth's signed two_factor cookie). */
async function twoFactorUserId(ctx: HookCtx): Promise<string | null> {
  const cookie = ctx.context.createAuthCookie("two_factor");
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (!identifier) return null;
  const found = await ctx.context.internalAdapter.findVerificationValue(identifier);
  return found && new Date(found.expiresAt).getTime() > Date.now() ? found.value : null;
}

/** Whose code is checked: the user waiting at sign-in, or the signed-in user (Better Auth accepts both). */
async function secondFactorUserId(ctx: HookCtx): Promise<string | null> {
  return (await twoFactorUserId(ctx)) ?? (await getSessionFromCtx(ctx))?.user.id ?? null;
}

/** A wrong TOTP or backup code (not a missing challenge or a lock), which counts against the account. */
const WRONG_CODE = new Set(["INVALID_CODE", "INVALID_BACKUP_CODE"]);

/**
 * The per-IP count is taken before the code is checked, so parallel requests can't all pass a check
 * made before the others are counted. Refusals that never test a code, and an accepted code, give
 * the point back (here or in afterTwoFactor); a failed check keeps it.
 */
async function beforeTwoFactor(ctx: HookCtx) {
  const ip = clientIp(headersOf(ctx));
  const perIp = ownerLimits.twoFactorIp();
  const attempt = await perIp.consume(ip);
  if (!attempt.allowed) throw tooMany(attempt.retryAfter);
  // "Trust this device" would skip the second factor for 30 days: not allowed for the owner console.
  if (bodyField(ctx, "trustDevice") === true) {
    await perIp.reward(ip);
    throw new APIError("BAD_REQUEST", { code: "TRUST_DEVICE_DISABLED", message: "Not available." });
  }
  if (bodyField(ctx, "disableSession") === true) {
    await perIp.reward(ip);
    throw new APIError("BAD_REQUEST", { code: "INVALID_REQUEST", message: "Not available." });
  }

  const userId = await secondFactorUserId(ctx);
  if (!userId) return; // Better Auth answers INVALID_TWO_FACTOR_COOKIE (the point is kept)
  const lock = await secondFactorLock(userId);
  if (lock.over) {
    await perIp.reward(ip);
    throw tooMany(lock.retryAfter, SECOND_FACTOR_LOCKED);
  }

  if (ctx.path !== "/two-factor/verify-totp") return;
  const secret = await loadTotpSecret(userId);
  if (!secret) return;
  const step = await matchTotpStep(secret, bodyString(ctx, "code"));
  if (step === null) return; // wrong code: Better Auth refuses it and the after-hook counts it
  if (!(await claimTotpStep(userId, step))) {
    await countSecondFactorFailure(userId);
    throw APIError.from("UNAUTHORIZED", TWO_FACTOR_ERROR_CODES.INVALID_CODE);
  }
}

async function afterTwoFactor(ctx: HookCtx) {
  const returned = returnedOf(ctx);
  if (!isAPIError(returned)) {
    // Accepted: the attempt counted in beforeTwoFactor is given back.
    await ownerLimits.twoFactorIp().reward(clientIp(headersOf(ctx)));
    return;
  }
  const code = (returned.body as { code?: unknown } | undefined)?.code;
  if (typeof code !== "string" || !WRONG_CODE.has(code)) return;
  const userId = await secondFactorUserId(ctx);
  if (userId) await countSecondFactorFailure(userId);
}

/* ----------------------------------------------------------------------------------------------- */
/* Passwords                                                                                        */
/* ----------------------------------------------------------------------------------------------- */

async function beforeForgotPassword(ctx: HookCtx) {
  const ip = clientIp(headersOf(ctx));
  const ipRate = await forgotLimits.ip().consume(ip);
  if (!ipRate.allowed) throw tooMany(ipRate.retryAfter);
  await requireTurnstile(ctx, "forgot_password");
  if (bodyField(ctx, "redirectTo") !== undefined) throw new APIError("BAD_REQUEST", { code: "INVALID_REQUEST", message: "Invalid request." });
  const email = normalizeEmail(bodyString(ctx, "email"));
  const perEmail = await forgotLimits.email().consume(email);
  // Over the per-email limit: the same answer as always, and nothing is created or sent.
  if (!perEmail.allowed) return ctx.json(FORGOT_OK);
}

async function beforeResetPassword(ctx: HookCtx) {
  const token = bodyString(ctx, "token");
  const password = bodyString(ctx, "newPassword");
  if (!token || token.length > 200) throw APIError.from("BAD_REQUEST", BASE_ERROR_CODES.INVALID_TOKEN);
  const identifier = `reset-password:${token}`;
  const found = await ctx.context.internalAdapter.findVerificationValue(identifier);
  const live = !!found && new Date(found.expiresAt).getTime() > Date.now();
  const account = live ? await findAccountById(found.value) : null;
  if (!canResetPassword(account)) throw new APIError("BAD_REQUEST", { code: "INVALID_TOKEN", message: RESET_EXPIRED });

  const problem = await passwordRejection(password, { email: account.email, name: account.name, business: account.businessName });
  if (problem) {
    const tries = await resetTriesLimit().consume(token);
    if (!tries.allowed || tries.consumed >= LIMITS.password.resetTriesPerToken.points) {
      await ctx.context.internalAdapter.deleteVerificationByIdentifier(identifier);
    }
    throw rejectPassword(problem);
  }
}

async function beforeChangePassword(ctx: HookCtx) {
  const session = await getSessionFromCtx(ctx);
  if (!session) return; // Better Auth answers 401
  const current = bodyString(ctx, "currentPassword");
  const next = bodyString(ctx, "newPassword");
  // Every attempt counts first; the ones that never test the current password, and a successful
  // change (afterHook), give the point back, so the count holds wrong current passwords only.
  const quota = await changePasswordLimit().consume(session.user.id);
  if (!quota.allowed) throw tooMany(quota.retryAfter);
  const giveBack = () => changePasswordLimit().reward(session.user.id);
  const account = await findAccountById(session.user.id);
  if (!account) {
    await giveBack();
    throw new APIError("UNAUTHORIZED", { code: "UNAUTHORIZED", message: "Unauthorized" });
  }
  const problem = await passwordRejection(next, { email: account.email, name: account.name, business: account.businessName });
  if (problem) {
    await giveBack();
    throw rejectPassword(problem);
  }
  if (current === next) {
    await giveBack();
    throw rejectPassword(SAME_PASSWORD);
  }
  // Always sign out the other devices (plan section 6: revokeOtherSessions on change).
  return { context: { body: { ...(ctx.body as object), revokeOtherSessions: true } } };
}

/* ----------------------------------------------------------------------------------------------- */
/* Sessions                                                                                         */
/* ----------------------------------------------------------------------------------------------- */

/** Better Auth endpoints that act on the current session. */
const SESSION_PATHS = new Set([
  "/get-session",
  "/change-password",
  "/list-sessions",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/two-factor/generate-backup-codes",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/list-user-passkeys",
  "/passkey/delete-passkey",
]);
const PASSKEY_REGISTRATION = new Set(["/passkey/generate-register-options", "/passkey/verify-registration"]);
const PASSKEY_MANAGEMENT = new Set(["/passkey/list-user-passkeys", "/passkey/delete-passkey", ...PASSKEY_REGISTRATION]);

/** Applies idle timeout and account status to Better Auth's own session endpoints. */
async function enforceSession(ctx: HookCtx) {
  const found = await getSessionFromCtx(ctx);
  if (!found) return null;
  const facts = await loadSessionFacts(found.session.id);
  if (facts && sessionVerdict(facts) === "ok") {
    await touchSession(facts);
    return facts;
  }
  await deleteSessionById(found.session.id);
  ctx.context.session = null;
  deleteSessionCookie(ctx);
  if (ctx.path === "/get-session") return null;
  throw new APIError("UNAUTHORIZED", { code: "UNAUTHORIZED", message: "Unauthorized" });
}

async function beforeSessionPath(ctx: HookCtx) {
  const facts = await enforceSession(ctx);
  if (!PASSKEY_MANAGEMENT.has(ctx.path)) return;
  // Passkeys belong to the owner console only; adding one needs a fresh step-up (D23).
  if (!facts || facts.role !== "owner") throw new APIError("NOT_FOUND", { code: "NOT_FOUND", message: "Not found" });
  if (PASSKEY_REGISTRATION.has(ctx.path) && !(await hasFreshStepUp(facts.sessionId))) {
    throw new APIError("FORBIDDEN", { ...STEP_UP_REQUIRED });
  }
}

/* ----------------------------------------------------------------------------------------------- */

export const beforeHook = createAuthMiddleware(async (ctx) => {
  const c = ctx as unknown as HookCtx;
  switch (c.path) {
    case "/sign-in/email":
      return beforeOwnerSignIn(c);
    case "/request-password-reset":
      return beforeForgotPassword(c);
    case "/reset-password":
      return beforeResetPassword(c);
    case "/two-factor/verify-totp":
    case "/two-factor/verify-backup-code":
      return beforeTwoFactor(c);
  }
  if (SESSION_PATHS.has(c.path)) {
    await beforeSessionPath(c);
    if (c.path === "/change-password") return beforeChangePassword(c);
  }
});

export const afterHook = createAuthMiddleware(async (ctx) => {
  const c = ctx as unknown as HookCtx;
  switch (c.path) {
    case "/sign-in/email":
      return afterOwnerSignIn(c);
    case "/two-factor/verify-totp":
    case "/two-factor/verify-backup-code":
      return afterTwoFactor(c);
    case "/change-password": {
      const session = c.context.session ?? c.context.newSession;
      if (isAPIError(returnedOf(c)) || !session) return; // a wrong current password keeps its point
      await changePasswordLimit().reward(session.user.id);
      if (session.user.email) sendEmailLater("password_changed", session.user.email, {});
      return;
    }
  }
});

/* ----------------------------------------------------------------------------------------------- */
/* Session create guard                                                                             */
/* ----------------------------------------------------------------------------------------------- */

const USER_SESSION_PATHS = new Set(["/sign-in/account", "/verify-approval", "/change-password"]);
/** /sign-in/email only creates the throw-away session the twoFactor plugin deletes again. */
const OWNER_SESSION_PATHS = new Set([
  "/sign-in/email",
  "/two-factor/verify-totp",
  "/two-factor/verify-backup-code",
  "/passkey/verify-authentication",
  "/change-password",
]);
const OWNER_LOGIN_PATHS = new Set(["/two-factor/verify-totp", "/two-factor/verify-backup-code", "/passkey/verify-authentication"]);

export async function sessionCreateBefore(session: { userId: string }, ctx: GenericEndpointContext | null) {
  const path = ctx?.path ?? "";
  const account = await findAccountById(session.userId);
  const refuse = () => {
    log.warn("session refused by guard", { path, userId: session.userId });
    return invalidCredentials();
  };
  if (!account || account.status !== "approved") throw refuse();
  if (account.role === "user") {
    if (!USER_SESSION_PATHS.has(path) || !account.emailVerified || !account.activatedAt) throw refuse();
    return;
  }
  if (!OWNER_SESSION_PATHS.has(path) || !account.twoFactorEnabled) throw refuse();
  return { data: { expiresAt: new Date(Date.now() + LIMITS.sessions.ownerAbsoluteSeconds * 1000) } };
}

export async function sessionCreateAfter(session: { id: string; userId: string; userAgent?: string | null }, ctx: GenericEndpointContext | null) {
  const path = ctx?.path ?? "";
  try {
    const headers = ctx ? headersOf(ctx) : new Headers();
    const ip = clientIp(headers);
    if (OWNER_LOGIN_PATHS.has(path)) await ownerLoggedIn(session, ip, path);
    else if (path === "/sign-in/account" || path === "/verify-approval") {
      await withSystem((tx) => audit(tx, { actorId: session.userId, action: "user.sign_in", target: `user:${session.userId}`, ip }));
    }
  } catch (error) {
    log.error("session create follow-up failed", { path, error });
  }
}

/** Audit every owner login and email the owner when the device + network wasn't seen in 90 days. */
async function ownerLoggedIn(session: { userId: string; userAgent?: string | null }, ip: string, path: string) {
  const device = deviceLabel(session.userAgent);
  const ipHash = hmac("ip", ip);
  const account = await findAccountById(session.userId);
  const seen = await withSystem(async (tx) => {
    const rows = await tx
      .select({ id: auditLog.id })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.actorId, session.userId),
          eq(auditLog.action, "owner.login"),
          eq(auditLog.ipHash, ipHash),
          sql`${auditLog.meta}->>'device' = ${device}`,
          gt(auditLog.createdAt, sql`now() - interval '90 days'`),
        ),
      )
      .limit(1);
    await audit(tx, { actorId: session.userId, action: "owner.login", target: `user:${session.userId}`, ip, meta: { device, method: path } });
    return rows.length > 0;
  });
  if (!seen && account) {
    sendEmailLater("owner_new_device", account.email, { time: new Date().toUTCString(), device, ipHint: ipHint(ip) });
  }
}

/** The first two parts of the address ("203.0…", "2001:db8…"): enough to recognise the network, never the full IP. */
function ipHint(ip: string) {
  return ip === "direct" ? "unknown" : `${ip.split(/[.:]/).slice(0, 2).join(ip.includes(":") ? ":" : ".")}…`;
}

/**
 * Reset link for an eligible account only; queued without waiting (no timing difference). The owner's
 * link opens the reset page of the owner console, which leads back to the console sign-in.
 */
export function sendResetLink(data: { user: { id: string }; token: string }) {
  void (async () => {
    const account = await findAccountById(data.user.id);
    if (!canResetPassword(account)) return;
    const page = account.role === "owner" ? `${OWNER_BASE}/reset-password` : "/reset-password";
    const url = `${config().APP_URL}${page}?token=${encodeURIComponent(data.token)}`;
    sendEmailLater("reset_link", account.email, { url });
  })().catch((error) => log.error("reset link not queued", { error }));
}

/**
 * After a reset (Better Auth has already spent the link and deleted every session of the account).
 * Users get "password changed". For the owner: other reset links and sign-ins still waiting for their
 * second factor are deleted too, the reset is audited, and the alert email names the time, device and
 * network (first two parts of the address only). Two-factor stays on.
 */
export async function passwordWasReset(user: { id: string; email: string }, request?: Request) {
  const account = await findAccountById(user.id);
  if (!account || account.role !== "owner") {
    sendEmailLater("password_changed", user.email, {});
    return;
  }
  const headers = request?.headers ?? new Headers();
  const ip = clientIp(headers);
  const device = deviceLabel(headers.get("user-agent"));
  sendEmailLater("owner_password_changed", account.email, { time: new Date().toUTCString(), device, ipHint: ipHint(ip) });
  try {
    await withSystem(async (tx) => {
      await tx.delete(verifications).where(eq(verifications.value, account.id));
      await audit(tx, { actorId: account.id, action: "owner.password_reset", target: `user:${account.id}`, ip, meta: { device } });
    });
  } catch (error) {
    // The new password is already saved; the alert email is queued either way.
    log.error("owner password reset follow-up failed", { error });
  }
}
