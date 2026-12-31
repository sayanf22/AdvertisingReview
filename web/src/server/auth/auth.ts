import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { isAPIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import { brand } from "@/lib/brand";
import { config } from "../config";
import { getDb } from "../db";
import * as schema from "../db/schema";
import { NO_IP_HEADER, REAL_IP_HEADER } from "../http/ip";
import { LIMITS } from "../limits";
import { log } from "../log";
import { hashPassword, verifyPassword } from "./argon2";
import { cardAuth } from "./card-auth-plugin";
import { afterHook, beforeHook, passwordWasReset, sendResetLink, sessionCreateAfter, sessionCreateBefore } from "./hooks";

/**
 * Better Auth configuration (plan.md B3, D6, D7, D9, D10, D12, D23).
 *
 * - Users are never created by Better Auth (`disableSignUp`, /sign-up/email disabled): only the card
 *   sign-up transaction inserts them. Users sign in through the `cardAuth` plugin
 *   (/api/auth/sign-in/account); the built-in /sign-in/email is for the owner console and always ends
 *   in a TOTP (or passkey) step.
 * - Sessions live in PostgreSQL (no cookie cache), 30 days absolute for users (no refresh), 7 days for
 *   owners (session create hook); idle timeouts are enforced in src/server/auth/session.ts and the
 *   before-hook.
 * - Cookies: prefix `dtt`, HttpOnly, SameSite=Strict, Secure (and `__Secure-`) when APP_URL is https.
 * - Rate limits: our own limits (src/server/limits.ts) in the hooks and plugin, plus Better Auth's
 *   limiter in the database as a coarse second layer. Client IP from X-Real-IP only behind Nginx.
 *
 * Created lazily: `next build` imports this module without any secrets.
 */

function createAuth() {
  const cfg = config();
  const origin = new URL(cfg.APP_URL).origin;
  const secure = new URL(cfg.APP_URL).protocol === "https:";

  return betterAuth({
    appName: brand.name,
    baseURL: cfg.BETTER_AUTH_URL,
    basePath: "/api/auth",
    secret: cfg.BETTER_AUTH_SECRET,
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: {
      level: "warn",
      log: (level, message, ...args) => {
        const write = level === "error" ? log.error : level === "warn" ? log.warn : log.info;
        write(`better-auth: ${message}`, args.length ? { details: args } : undefined);
      },
    },
    // Client errors (wrong password, limits, validation) are normal answers, not log lines; server
    // errors go through our redacting logger instead of Better Auth's console output.
    onAPIError: {
      onError: (error) => {
        if (isAPIError(error)) {
          if (error.statusCode >= 500) log.error("better-auth endpoint failed", { status: error.statusCode, error });
          return;
        }
        log.error("better-auth endpoint failed", { error });
      },
    },
    database: drizzleAdapter(getDb(), { provider: "pg", usePlural: true, schema, transaction: true }),

    user: {
      additionalFields: {
        role: { type: "string", required: false, input: false, defaultValue: "user" },
        status: { type: "string", required: false, input: false, defaultValue: "pending" },
        kind: { type: "string", required: false, input: false },
        phone: { type: "string", required: false, input: false, returned: false },
        businessName: { type: "string", required: false, input: false },
        approvedAt: { type: "date", required: false, input: false, returned: false },
        approvedBy: { type: "string", required: false, input: false, returned: false },
        activatedAt: { type: "date", required: false, input: false },
      },
    },

    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: 15,
      maxPasswordLength: 128,
      password: {
        hash: hashPassword,
        verify: ({ hash, password }) => verifyPassword(hash, password),
      },
      resetPasswordTokenExpiresIn: LIMITS.password.resetLinkSeconds,
      revokeSessionsOnPasswordReset: true,
      // Only activated user accounts get a link; the check and the queueing run after the response
      // is decided, so the timing is the same for every email.
      // Users and the owner (with two-factor on) get a link; the owner's opens the console's reset page.
      sendResetPassword: async ({ user, token }) => sendResetLink({ user, token }),
      onPasswordReset: async ({ user }, request) => passwordWasReset(user, request),
    },

    session: {
      expiresIn: LIMITS.sessions.userAbsoluteSeconds,
      disableSessionRefresh: true,
      cookieCache: { enabled: false },
    },

    verification: { storeIdentifier: "hashed" },

    advanced: {
      cookiePrefix: "dtt",
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: "strict", secure, path: "/" },
      database: { generateId: "uuid" },
      ipAddress: { ipAddressHeaders: [cfg.TRUST_PROXY ? REAL_IP_HEADER : NO_IP_HEADER] },
    },

    rateLimit: {
      enabled: true,
      storage: "database",
      window: LIMITS.betterAuth.default.window,
      max: LIMITS.betterAuth.default.max,
      customRules: { ...LIMITS.betterAuth.rules },
    },

    disabledPaths: [
      "/sign-up/email",
      "/sign-in/social",
      "/change-email",
      "/delete-user",
      "/update-user",
      "/update-session",
      "/send-verification-email",
      "/verify-email",
      "/link-social",
      // Owner two-factor is set up once by the CLI and can't be switched off or read back over HTTP.
      "/two-factor/enable",
      "/two-factor/disable",
      "/two-factor/get-totp-uri",
      "/two-factor/send-otp",
      "/two-factor/verify-otp",
      // Never used by the console or the user screens: owner backup codes come only from `npm run owner:create`,
      // and session lists, password checks and social-account endpoints are not offered.
      "/two-factor/generate-backup-codes",
      "/verify-password",
      "/list-sessions",
      "/revoke-session",
      "/revoke-other-sessions",
      "/list-accounts",
      "/account-info",
      "/unlink-account",
      "/get-access-token",
      "/refresh-token",
      "/passkey/update-passkey",
    ],

    hooks: { before: beforeHook, after: afterHook },

    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => sessionCreateBefore(session, ctx),
          after: async (session, ctx) => sessionCreateAfter(session, ctx),
        },
      },
    },

    plugins: [
      twoFactor({ issuer: brand.name, backupCodeOptions: { storeBackupCodes: "encrypted" } }),
      passkey({
        rpID: cfg.APP_HOSTNAME,
        rpName: brand.name,
        origin,
        authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      }),
      // After twoFactor: its after-hook on /sign-in/email must run first.
      cardAuth(),
    ],
  });
}

type Auth = ReturnType<typeof createAuth>;
const state: { auth?: Auth } = ((globalThis as { __dttAuth?: { auth?: Auth } }).__dttAuth ??= {});

export function getAuth(): Auth {
  state.auth ??= createAuth();
  return state.auth;
}
