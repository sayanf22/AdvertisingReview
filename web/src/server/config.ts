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
    /** Where uploaded images live: local = files in MEDIA_DIR; r2 = a private Cloudflare R2 bucket. */
    MEDIA_STORAGE: z.enum(["local", "r2"]).default("local"),
    R2_ACCOUNT_ID: z
      .string()
      .regex(/^[0-9a-f]{32}$/, "must be the 32-character Cloudflare account ID")
      .optional(),
    R2_ACCESS_KEY_ID: z
      .string()
      .regex(/^[A-Za-z0-9]{16,128}$/, "must be the R2 Access Key ID")
      .optional(),
    R2_SECRET_ACCESS_KEY: z
      .string()
      .regex(/^[A-Za-z0-9+/=]{32,128}$/, "must be the R2 Secret Access Key")
      .optional(),
    R2_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, "must be an R2 bucket name")
      .optional(),
    /** Test override: the S3 stub instead of https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com. */
    R2_ENDPOINT: httpUrl.optional(),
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

    // R2: all four values or none (the switch can be prepared while MEDIA_STORAGE is still local).
    const r2 = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"] as const;
    const missing = r2.filter((name) => c[name] === undefined);
    if (missing.length > 0 && missing.length < r2.length) {
      for (const name of missing) fail(name, "is required when any R2_ variable is set (set all four or none)");
    } else if (c.MEDIA_STORAGE === "r2") {
      for (const name of missing) fail(name, "is required when MEDIA_STORAGE=r2");
    }
    if (c.R2_ENDPOINT !== undefined) {
      const endpoint = new URL(c.R2_ENDPOINT);
      if (endpoint.pathname !== "/" || endpoint.search || endpoint.hash) fail("R2_ENDPOINT", "must be an origin without path, query or hash");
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
    for (const name of ["TURNSTILE_SITEVERIFY_URL", "HIBP_API_URL", "EMAIL_CAPTURE_DIR", "R2_ENDPOINT"] as const) {
      if (c[name] !== undefined) fail(name, "is a test override and must not be set in production");
    }
    const named: Record<string, string> = {
      BETTER_AUTH_SECRET: c.BETTER_AUTH_SECRET,
      CARD_PEPPER: c.CARD_PEPPER,
      APP_SECRET: c.APP_SECRET,
      PRINT_FILE_KEY: Buffer.from(c.PRINT_FILE_KEY, "base64").toString("latin1"),
      RESEND_WEBHOOK_SECRET: Buffer.from((c.RESEND_WEBHOOK_SECRET ?? "").slice("whsec_".length), "base64").toString("latin1"),
    };
    if (c.R2_SECRET_ACCESS_KEY !== undefined) named.R2_SECRET_ACCESS_KEY = c.R2_SECRET_ACCESS_KEY;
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
