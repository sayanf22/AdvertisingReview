import type { BetterAuthPlugin } from "better-auth";
import { APIError, BASE_ERROR_CODES } from "better-auth";
import { createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie, setSessionCookie } from "better-auth/cookies";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit";
import { config } from "../config";
import { hmac, randomDigits, randomToken, safeEqual, sha256 } from "../crypto";
import { withSystem } from "../db/context";
import { approvalCodes, claims, pendingVerifications, qrCodes, users } from "../db/schema";
import { sendEmailLater } from "../email/queue";
import { clientIp } from "../http/ip";
import { LIMITS } from "../limits";
import { log } from "../log";
import { limiter } from "../ratelimit";
import { circuitForced, countCircuit } from "../security-state";
import { TURNSTILE_REQUIRED, verifyTurnstile } from "../turnstile";
import { canResetPassword, findAccountById, findCredentialByEmail, type AccountRow } from "./accounts";
import { hashPassword, verifyPassword } from "./argon2";
import { isEmail, normalizeEmail } from "./email";

/**
 * `cardAuth`: the user sign-in flow of plan section 4 step 5 as Better Auth endpoints (D7).
 *
 *   POST /api/auth/sign-in/account   email + password → state, pending-verification session, or full session
 *   POST /api/auth/verify-approval   6-digit approval code → card bound for good, full session
 *   POST /api/auth/resend-approval   new approval code (1/min, 5/day)
 *   POST /api/auth/reset-token-valid does a reset link still work? (does not spend it)
 *
 * Result shapes and texts are the ones the screens already use (src/lib/auth.ts, src/lib/claims.ts).
 * Errors: `{ error, ... }` with 400/401/409/429. Every response is the same for an unknown email, a
 * wrong password and an account that is not a user account; the account state is shown only after
 * the right password.
 */

export const GENERIC = "Email or password is incorrect.";
export const SIGN_IN_AGAIN = "Please sign in again.";
const CODE_EXPIRED = "This code has expired. Send a new one.";
const CODE_DEAD = "Too many wrong tries. Send a new code.";
const codeWrong = (left: number) => `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.`;
const CARD_PROBLEM = "This card can't be set up right now. Please contact the shop.";
const WAIT_RESEND = "Please wait a moment before asking again.";
const RESEND_DAY = "You've asked for a new code too many times today. Try again tomorrow.";
export { TURNSTILE_REQUIRED };
const lockedMessage = (seconds: number) =>
  `Too many wrong passwords. Sign-in is paused for ${Math.max(1, Math.ceil(seconds / 60))} minutes.`;

/** Short pending-verification session: right password, approval code still needed (15 min). */
export function pendingCookieName() {
  return new URL(config().APP_URL).protocol === "https:" ? "__Host-dtt_pv" : "dtt_pv";
}

const signInLimits = {
  /** Wrong passwords per email (also unknown emails): 5 → 15-minute lock. */
  email: () => limiter("signin_email", LIMITS.signIn.perEmail),
  /** Wrong passwords per IP in 15 minutes: 3 → Turnstile. */
  ipWindow: () => limiter("signin_ip_15m", { points: LIMITS.signIn.turnstileAfter, duration: LIMITS.signIn.turnstileWindowSeconds }),
  /** Wrong passwords per IP per hour: 20 → 429. */
  ipHour: () => limiter("signin_ip_1h", LIMITS.signIn.perIpHour),
};
const verifyIpLimit = () => limiter("approval_verify_ip", LIMITS.approvalCode.verifyPerIpHour);
const resendDayLimit = () => limiter("approval_resend_day", LIMITS.approvalCode.resendPerDay);
const tokenCheckLimit = () => limiter("reset_token_check_ip", LIMITS.password.tokenCheckPerIpHour);

type Ctx = { headers?: Headers; request?: Request };
const headersOf = (ctx: Ctx) => ctx.headers ?? ctx.request?.headers ?? new Headers();

function tooMany(retryAfter: number, error: string, extra: Record<string, unknown> = {}) {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  return new APIError("TOO_MANY_REQUESTS", { error, retryAfter: seconds, ...extra }, { "Retry-After": String(seconds) });
}

const unauthorized = (error = GENERIC) => new APIError("UNAUTHORIZED", { error });

/**
 * A failed sign-in. The attempt was already counted per email and IP before the password check
 * (`emailCount` is this attempt's count); this adds it to the global circuit, and the 5th failure for
 * an email locks it and (for a real account) emails it.
 */
async function recordSignInFailure(email: string, account: AccountRow | null, emailCount: number) {
  await countCircuit("sign_in");
  if (emailCount === LIMITS.signIn.perEmail.points) {
    await signInLimits.email().block(email, LIMITS.signIn.lockSeconds);
    if (account && account.role === "user") {
      sendEmailLater("account_locked", account.email, { minutes: Math.round(LIMITS.signIn.lockSeconds / 60) });
    }
  }
}

async function createPendingVerification(userId: string) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + LIMITS.signIn.pendingVerificationSeconds * 1000);
  await withSystem(async (tx) => {
    // One live pending session per account.
    await tx.delete(pendingVerifications).where(eq(pendingVerifications.userId, userId));
    await tx.insert(pendingVerifications).values({ tokenHash: sha256(token), userId, expiresAt });
  });
  return { token, maxAge: LIMITS.signIn.pendingVerificationSeconds };
}

async function readPendingUser(ctx: { getCookie: (name: string) => string | null }): Promise<string | null> {
  const token = ctx.getCookie(pendingCookieName());
  if (!token || token.length > 100) return null;
  const rows = await withSystem((tx) =>
    tx
      .select({ userId: pendingVerifications.userId })
      .from(pendingVerifications)
      .where(and(eq(pendingVerifications.tokenHash, sha256(token)), gt(pendingVerifications.expiresAt, sql`now()`)))
      .limit(1),
  );
  return rows[0]?.userId ?? null;
}

function pendingCookieAttributes(maxAge: number) {
  const secure = new URL(config().APP_URL).protocol === "https:";
  return { httpOnly: true, secure, sameSite: "strict" as const, path: "/", maxAge };
}

/** A user who entered the right password and still needs the approval code. */
async function pendingAccount(ctx: { getCookie: (name: string) => string | null }) {
  const userId = await readPendingUser(ctx);
  if (!userId) return null;
  const account = await findAccountById(userId);
  if (!account || account.role !== "user" || account.status !== "approved" || account.activatedAt) return null;
  return account;
}

type VerifyOutcome =
  | { kind: "signin" }
  | { kind: "expired" }
  | { kind: "dead" }
  | { kind: "wrong"; left: number }
  | { kind: "card" }
  | { kind: "ok"; email: string; name: string };

export const cardAuth = () =>
  ({
    id: "card-auth",
    endpoints: {
      signInAccount: createAuthEndpoint(
        "/sign-in/account",
        {
          method: "POST",
          body: z.strictObject({
            email: z.string().max(320),
            password: z.string().min(1).max(1024),
            turnstileToken: z.string().max(2048).optional(),
          }),
        },
        async (ctx) => {
          const ip = clientIp(headersOf(ctx));
          const email = normalizeEmail(ctx.body.email);
          const { password } = ctx.body;

          // Every attempt is counted before any check, so parallel requests can't all pass a check
          // made before the others are counted. Refused attempts and the right password give it back,
          // so the counters end up holding wrong passwords only. Identical for known and unknown emails.
          const [byEmail, byIpWindow, byIpHour, forced] = await Promise.all([
            signInLimits.email().consume(email),
            signInLimits.ipWindow().consume(ip),
            signInLimits.ipHour().consume(ip),
            circuitForced("sign_in"),
          ]);
          const release = () =>
            Promise.all([signInLimits.email().reward(email), signInLimits.ipWindow().reward(ip), signInLimits.ipHour().reward(ip)]);

          // Locks and hard limits first.
          if (!byEmail.allowed) {
            await release();
            throw tooMany(byEmail.retryAfter, lockedMessage(byEmail.retryAfter));
          }
          if (!byIpHour.allowed) {
            await release();
            throw tooMany(byIpHour.retryAfter, "Too many attempts from this network. Please try again later.");
          }

          // The counts include this attempt: Turnstile once 3 earlier attempts are counted.
          const after = LIMITS.signIn.turnstileAfter;
          const turnstileNeeded = forced || byEmail.consumed - 1 >= after || byIpWindow.consumed - 1 >= after;
          if (turnstileNeeded && !(await verifyTurnstile(ctx.body.turnstileToken, { ip, action: "sign_in" }))) {
            await release();
            throw new APIError("BAD_REQUEST", { ...TURNSTILE_REQUIRED });
          }

          // Exactly one Argon2 operation on every path, so timing does not reveal whether the email exists.
          const account = isEmail(email) ? await findCredentialByEmail(email) : null;
          let ok = false;
          if (account?.passwordHash) ok = await verifyPassword(account.passwordHash, password);
          else await hashPassword(password);

          // Owner and staff accounts never sign in here (they need two-factor on the console).
          if (!ok || !account || account.role !== "user") {
            await recordSignInFailure(email, account, byEmail.consumed);
            throw unauthorized();
          }
          await Promise.all([signInLimits.email().delete(email), signInLimits.ipWindow().reward(ip), signInLimits.ipHour().reward(ip)]);

          if (account.status === "pending") return ctx.json({ state: "pending" as const, email });
          if (account.status !== "approved") return ctx.json({ state: "blocked" as const, email });

          if (!account.activatedAt) {
            const pending = await createPendingVerification(account.id);
            ctx.setCookie(pendingCookieName(), pending.token, pendingCookieAttributes(pending.maxAge));
            return ctx.json({ state: "needs-code" as const, email });
          }
          if (!account.emailVerified) return ctx.json({ state: "blocked" as const, email });

          const session = await ctx.context.internalAdapter.createSession(account.id);
          const user = session ? await ctx.context.internalAdapter.findUserById(account.id) : null;
          if (!session || !user) throw unauthorized();
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true as const, email });
        },
      ),

      verifyApproval: createAuthEndpoint(
        "/verify-approval",
        { method: "POST", body: z.strictObject({ code: z.string().max(32) }) },
        async (ctx) => {
          const ip = clientIp(headersOf(ctx));
          const userId = await readPendingUser(ctx);
          if (!userId) throw unauthorized(SIGN_IN_AGAIN);
          const rate = await verifyIpLimit().consume(ip);
          if (!rate.allowed) throw tooMany(rate.retryAfter, "Too many tries from this network. Please try again later.");

          const digits = ctx.body.code.replace(/\D/g, "");
          const outcome = await withSystem(async (tx): Promise<VerifyOutcome> => {
            // Lock order (also used by the owner approval flow): users → approval_codes → claims → qr_codes.
            const [user] = await tx
              .select({ id: users.id, email: users.email, name: users.name, role: users.role, status: users.status, activatedAt: users.activatedAt })
              .from(users)
              .where(eq(users.id, userId))
              .for("update");
            if (!user || user.role !== "user" || user.status !== "approved" || user.activatedAt) return { kind: "signin" };

            const [code] = await tx.select().from(approvalCodes).where(eq(approvalCodes.userId, user.id)).for("update");
            const tries = LIMITS.approvalCode.tries;
            if (!code || code.usedAt || code.expiresAt.getTime() <= Date.now()) return { kind: "expired" };
            if (code.tries >= tries) return { kind: "dead" };

            const match = digits.length === 6 && safeEqual(hmac("pepper", user.id, digits), code.codeHmac);
            if (!match) {
              const used = code.tries + 1;
              await tx.update(approvalCodes).set({ tries: used }).where(eq(approvalCodes.id, code.id));
              return used >= tries ? { kind: "dead" } : { kind: "wrong", left: tries - used };
            }

            const [claim] = await tx
              .select()
              .from(claims)
              .where(and(eq(claims.userId, user.id), eq(claims.status, "approved")))
              .for("update");
            const [card] = claim ? await tx.select().from(qrCodes).where(eq(qrCodes.id, claim.qrId)).for("update") : [];
            if (!claim || !card || card.status !== "approved" || card.claimId !== claim.id) return { kind: "card" };

            const now = new Date();
            await tx.update(approvalCodes).set({ usedAt: now }).where(eq(approvalCodes.id, code.id));
            await tx.update(users).set({ emailVerified: true, activatedAt: now }).where(eq(users.id, user.id));
            // The permanent binding: the qr_binding_guard trigger refuses any later change of account_id.
            await tx.update(qrCodes).set({ status: "active", accountId: user.id }).where(eq(qrCodes.id, card.id));
            await tx.update(claims).set({ status: "activated" }).where(eq(claims.id, claim.id));
            await tx.delete(pendingVerifications).where(eq(pendingVerifications.userId, user.id));
            await audit(tx, { actorId: user.id, action: "card.activate", target: `qr:${card.publicId}`, ip, meta: { claimId: claim.id } });
            return { kind: "ok", email: user.email, name: user.name };
          });

          switch (outcome.kind) {
            case "signin":
              ctx.setCookie(pendingCookieName(), "", pendingCookieAttributes(0));
              throw unauthorized(SIGN_IN_AGAIN);
            case "expired":
              throw new APIError("BAD_REQUEST", { error: CODE_EXPIRED, dead: true });
            case "dead":
              throw new APIError("BAD_REQUEST", { error: CODE_DEAD, dead: true });
            case "wrong":
              throw new APIError("BAD_REQUEST", { error: codeWrong(outcome.left) });
            case "card":
              throw new APIError("CONFLICT", { error: CARD_PROBLEM });
          }

          sendEmailLater("welcome", outcome.email, { name: outcome.name });
          ctx.setCookie(pendingCookieName(), "", pendingCookieAttributes(0));
          const session = await ctx.context.internalAdapter.createSession(userId);
          const user = session ? await ctx.context.internalAdapter.findUserById(userId) : null;
          if (!session || !user) throw unauthorized(SIGN_IN_AGAIN);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true as const, email: outcome.email });
        },
      ),

      resendApproval: createAuthEndpoint(
        "/resend-approval",
        { method: "POST", body: z.strictObject({}).optional() },
        async (ctx) => {
          const account = await pendingAccount(ctx);
          if (!account) throw new APIError("UNAUTHORIZED", { error: SIGN_IN_AGAIN, waitFor: 0 });

          const every = LIMITS.approvalCode.resendEverySeconds;
          const recent = await withSystem((tx) =>
            tx.select({ sentAt: approvalCodes.sentAt }).from(approvalCodes).where(eq(approvalCodes.userId, account.id)).limit(1),
          );
          const since = recent[0] ? (Date.now() - recent[0].sentAt.getTime()) / 1000 : Infinity;
          if (since < every) throw tooMany(every - since, WAIT_RESEND, { waitFor: Math.ceil(every - since) });

          const day = await resendDayLimit().consume(account.id);
          if (!day.allowed) throw tooMany(day.retryAfter, RESEND_DAY, { waitFor: day.retryAfter });

          const code = randomDigits(6);
          const expiresAt = new Date(Date.now() + LIMITS.approvalCode.lifetimeSeconds * 1000);
          const replaced = await withSystem(async (tx) => {
            const [user] = await tx.select({ id: users.id }).from(users).where(eq(users.id, account.id)).for("update");
            const [current] = await tx.select().from(approvalCodes).where(eq(approvalCodes.userId, account.id)).for("update");
            // Re-checked under the row lock, so two parallel requests can't both send.
            if (!user || (current && Date.now() - current.sentAt.getTime() < every * 1000)) return false;
            const values = { codeHmac: hmac("pepper", account.id, code), expiresAt, tries: 0, sentAt: new Date(), usedAt: null };
            await tx
              .insert(approvalCodes)
              .values({ userId: account.id, ...values })
              .onConflictDoUpdate({ target: approvalCodes.userId, set: values });
            await audit(tx, { actorId: account.id, action: "approval_code.resend", target: `user:${account.id}`, meta: { by: "user" } });
            return true;
          });
          if (!replaced) throw tooMany(every, WAIT_RESEND, { waitFor: every });
          sendEmailLater("approval_code", account.email, { code, name: account.name });
          return ctx.json({ ok: true as const, waitFor: every });
        },
      ),

      resetTokenValid: createAuthEndpoint(
        "/reset-token-valid",
        { method: "POST", body: z.strictObject({ token: z.string().min(1).max(200) }) },
        async (ctx) => {
          const ip = clientIp(headersOf(ctx));
          const rate = await tokenCheckLimit().consume(ip);
          if (!rate.allowed) throw tooMany(rate.retryAfter, "Too many tries from this network. Please try again later.");
          const found = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${ctx.body.token}`);
          const live = !!found && new Date(found.expiresAt).getTime() > Date.now();
          const valid = live && canResetPassword(await findAccountById(found.value));
          return ctx.json({ valid });
        },
      ),
    },

    hooks: {
      after: [
        {
          // Runs after the twoFactor plugin's hook (plugin order). If a session still exists here,
          // the second factor was skipped somehow: refuse it. Owners only sign in with TOTP or a passkey.
          matcher: (c: { path?: string }) => c.path === "/sign-in/email",
          handler: createAuthMiddleware(async (ctx) => {
            const created = ctx.context.newSession;
            if (!created) return;
            await ctx.context.internalAdapter.deleteSession(created.session.token);
            ctx.context.setNewSession(null);
            deleteSessionCookie(ctx);
            log.error("refused a password-only owner session", { userId: created.user.id });
            throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
