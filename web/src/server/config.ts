import { z } from "zod";

/**
 * Server configuration from environment variables (plan.md section 2, D4, D5).
 *
 * Parsed lazily: nothing here runs at import time, because `next build` imports route modules without
 * production secrets. Call `config()` inside request handlers, jobs and scripts. Server start
 * (src/instrumentation.ts) and worker start call it once so a bad environment fails fast.
 *
 * Error messages name the variable and the rule, never the value.
 */

const httpUrl = z.url({ protocol: /^https?$/ });
const postgresUrl = z.url({ protocol: /^postgres(ql)?$/ });
/** Random secret, e.g. `openssl rand -base64 32` (44 characters). */
const secret = z.string().min(32, "must be at least 32 characters (openssl rand -base64 32)");
/** AES-256 key: base64 of exactly 32 bytes. */
const aesKey = z
  .string()
  .refine((v) => Buffer.from(v, "base64").length === 32, "must be base64 of exactly 32 bytes (openssl rand -base64 32)");

/** Cloudflare's published test keys (always pass / always fail / token spent / forced challenge). */
const DUMMY_TURNSTILE = /^\dx0{10,}[A-Z]{2}$/;
/** Marker used by every placeholder secret in .env.example. */
const PLACEHOLDER = "insecure";

const schema = z
  .object({
    APP_ENV: z.enum(["production", "test", "development"]),
    APP_URL: httpUrl,
    APP_HOSTNAME: z.string().min(1),
    NEXT_PUBLIC_APP_URL: httpUrl,
    BETTER_AUTH_URL: httpUrl,
    DATABASE_URL: postgresUrl,
    BETTER_AUTH_SECRET: secret,
    CARD_PEPPER: secret,
    APP_SECRET: secret,
    PRINT_FILE_KEY: aesKey,
    TURNSTILE_SECRET: z.string().min(1),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().min(1),
    EMAIL_TRANSPORT: z.enum(["resend", "capture"]),
    EMAIL_FROM: z.string().min(3).max(200),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** Signing secret of the Resend webhook (bounces, complaints): "whsec_" + base64. */
    RESEND_WEBHOOK_SECRET: z
      .string()
      .regex(/^whsec_[A-Za-z0-9+/]{24,}={0,2}$/, "must be the webhook signing secret from Resend (whsec_...)")
      .optional(),
    EMAIL_CAPTURE_DIR: z.string().min(1).optional(),
    DEEPSEEK_API_KEY: z.string().min(1).optional(),
    MEDIA_DIR: z.string().min(1),
    TRUST_PROXY: z
      .enum(["0", "1"])
      .default("0")
      .transform((v) => v === "1"),
    NEXT_PUBLIC_TRACKING: z.enum(["on", "off"]).default("off"),
    TURNSTILE_SITEVERIFY_URL: httpUrl.optional(),
    HIBP_API_URL: httpUrl.optional(),
    PORT: z.coerce.number().int().min(1).max(65535).optional(),
  })
  .superRefine((c, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: "custom", path: [path], message });
    const app = new URL(c.APP_URL);

    if (app.pathname !== "/" || app.search || app.hash) fail("APP_URL", "must be an origin without path, query or hash");
    if (c.APP_HOSTNAME !== app.hostname) fail("APP_HOSTNAME", "must equal the host name of APP_URL");
    if (new URL(c.BETTER_AUTH_URL).origin !== app.origin) fail("BETTER_AUTH_URL", "must equal APP_URL");
    if (new URL(c.NEXT_PUBLIC_APP_URL).origin !== app.origin) fail("NEXT_PUBLIC_APP_URL", "must equal APP_URL");

    if (c.EMAIL_TRANSPORT === "resend" && !c.RESEND_API_KEY) fail("RESEND_API_KEY", "is required when EMAIL_TRANSPORT=resend");
    if (c.EMAIL_TRANSPORT === "capture" && !c.EMAIL_CAPTURE_DIR) fail("EMAIL_CAPTURE_DIR", "is required when EMAIL_TRANSPORT=capture");

    const secrets = [c.BETTER_AUTH_SECRET, c.CARD_PEPPER, c.APP_SECRET, c.PRINT_FILE_KEY];
    if (new Set(secrets).size !== secrets.length) {
      fail("BETTER_AUTH_SECRET", "BETTER_AUTH_SECRET, CARD_PEPPER, APP_SECRET and PRINT_FILE_KEY must all be different");
    }

    if (c.APP_ENV !== "production") return;

    // Production: no test seams, no placeholders, no dummy keys (D4).
    if (app.protocol !== "https:") fail("APP_URL", "must use https in production");
    if (c.EMAIL_TRANSPORT !== "resend") fail("EMAIL_TRANSPORT", "must be resend in production");
    // Off, every visitor would share one rate-limit key (Nginx's address) and the limits would block everyone.
    if (!c.TRUST_PROXY) fail("TRUST_PROXY", "must be 1 in production (behind Nginx, which sets X-Real-IP)");
    if (!c.RESEND_WEBHOOK_SECRET) fail("RESEND_WEBHOOK_SECRET", "is required in production (bounces and complaints, RUNBOOK step 6)");
    if (DUMMY_TURNSTILE.test(c.TURNSTILE_SECRET)) fail("TURNSTILE_SECRET", "Cloudflare test secrets are refused in production");
    if (DUMMY_TURNSTILE.test(c.NEXT_PUBLIC_TURNSTILE_SITE_KEY)) {
      fail("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "Cloudflare test site keys are refused in production");
    }
    for (const name of ["TURNSTILE_SITEVERIFY_URL", "HIBP_API_URL", "EMAIL_CAPTURE_DIR"] as const) {
      if (c[name] !== undefined) fail(name, "is a test override and must not be set in production");
    }
    const named = {
      BETTER_AUTH_SECRET: c.BETTER_AUTH_SECRET,
      CARD_PEPPER: c.CARD_PEPPER,
      APP_SECRET: c.APP_SECRET,
      PRINT_FILE_KEY: Buffer.from(c.PRINT_FILE_KEY, "base64").toString("latin1"),
      RESEND_WEBHOOK_SECRET: Buffer.from((c.RESEND_WEBHOOK_SECRET ?? "").slice("whsec_".length), "base64").toString("latin1"),
    };
    for (const [name, value] of Object.entries(named)) {
      if (value.toLowerCase().includes(PLACEHOLDER)) fail(name, "is the .env.example placeholder; generate a real secret");
    }
  });

export type Config = z.infer<typeof schema>;
/** An environment: `process.env` or a plain object in tests. */
export type Env = Record<string, string | undefined>;

/** Every variable the schema reads. Empty strings count as unset (`KEY=` lines in env files). */
const KEYS = Object.keys(schema.shape) as (keyof typeof schema.shape)[];

function pick(env: Env) {
  const out: Record<string, string> = {};
  for (const key of KEYS) {
    const value = env[key];
    if (value !== undefined && value !== "") out[key] = value;
  }
  return out;
}

function describe(error: z.ZodError) {
  return error.issues.map((i) => `- ${i.path.join(".") || "(env)"}: ${i.message}`).join("\n");
}

/** Pure parser, used by `config()` and the tests. Throws with a list of problems (no values). */
export function parseConfig(env: Env): Readonly<Config> {
  const result = schema.safeParse(pick(env));
  if (!result.success) throw new Error(`Invalid server configuration:\n${describe(result.error)}`);
  return Object.freeze(result.data);
}

let cached: Readonly<Config> | undefined;

/** The validated configuration of this process (parsed on first call, then cached). */
export function config(): Readonly<Config> {
  cached ??= parseConfig(process.env);
  return cached;
}

/** Migrations run with their own env file (/etc/designtotap/migrate.env) that holds only this URL. */
export function migratorDatabaseUrl(env: Env = process.env): string {
  const result = postgresUrl.safeParse(env.MIGRATOR_DATABASE_URL);
  if (!result.success) throw new Error("Invalid configuration:\n- MIGRATOR_DATABASE_URL: must be a postgres:// URL");
  return result.data;
}
