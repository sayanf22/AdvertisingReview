import { describe, expect, it, vi } from "vitest";
import { migratorDatabaseUrl, parseConfig } from "@/server/config";
import { testEnv } from "../support/test-env";

/** A production environment that passes every rule; each test breaks one thing. */
function productionEnv(overrides: Record<string, string | undefined> = {}) {
  return testEnv({
    APP_ENV: "production",
    APP_URL: "https://desintotap.in",
    APP_HOSTNAME: "desintotap.in",
    NEXT_PUBLIC_APP_URL: "https://desintotap.in",
    BETTER_AUTH_URL: "https://desintotap.in",
    BETTER_AUTH_SECRET: "a".repeat(44),
    CARD_PEPPER: "b".repeat(44),
    APP_SECRET: "c".repeat(44),
    PRINT_FILE_KEY: Buffer.alloc(32, 7).toString("base64"),
    TURNSTILE_SECRET: "0x4AAAAAAAreal-secret-for-tests",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAreal-site-key",
    EMAIL_TRANSPORT: "resend",
    RESEND_API_KEY: "re_test_key",
    RESEND_WEBHOOK_SECRET: `whsec_${Buffer.alloc(24, 9).toString("base64")}`,
    EMAIL_CAPTURE_DIR: undefined,
    TURNSTILE_SITEVERIFY_URL: undefined,
    HIBP_API_URL: undefined,
    TRUST_PROXY: "1",
    ...overrides,
  });
}

function problems(env: Record<string, string>) {
  try {
    parseConfig(env);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

describe("config", () => {
  it("accepts the .env.example values for local use", () => {
    const c = parseConfig(testEnv({ APP_ENV: "development" }));
    expect(c.APP_ENV).toBe("development");
    expect(c.TRUST_PROXY).toBe(false);
    expect(c.EMAIL_TRANSPORT).toBe("capture");
  });

  it("accepts a complete production environment", () => {
    const c = parseConfig(productionEnv());
    expect(c.APP_ENV).toBe("production");
    expect(c.TRUST_PROXY).toBe(true);
  });

  it("is lazy: importing the server modules with an empty environment does not throw", async () => {
    const saved = { ...process.env };
    try {
      for (const key of Object.keys(process.env)) delete process.env[key];
      vi.resetModules();
      await expect(import("@/server/config")).resolves.toBeDefined();
      await expect(import("@/server/crypto")).resolves.toBeDefined();
      await expect(import("@/server/log")).resolves.toBeDefined();
      await expect(import("@/server/db/index")).resolves.toBeDefined();
      await expect(import("@/server/db/context")).resolves.toBeDefined();
      await expect(import("@/server/audit")).resolves.toBeDefined();
    } finally {
      Object.assign(process.env, saved);
    }
  });

  it("refuses a missing APP_ENV and missing secrets", () => {
    const msg = problems(testEnv({ APP_ENV: undefined, CARD_PEPPER: undefined }));
    expect(msg).toContain("APP_ENV");
    expect(msg).toContain("CARD_PEPPER");
  });

  it("never prints secret values in errors", () => {
    const msg = problems(productionEnv({ CARD_PEPPER: "short-pepper-value" }));
    expect(msg).toContain("CARD_PEPPER");
    expect(msg).not.toContain("short-pepper-value");
  });

  it("production refuses Cloudflare test Turnstile keys", () => {
    expect(problems(productionEnv({ TURNSTILE_SECRET: "1x0000000000000000000000000000000AA" }))).toContain("TURNSTILE_SECRET");
    expect(problems(productionEnv({ TURNSTILE_SECRET: "2x0000000000000000000000000000000AA" }))).toContain("TURNSTILE_SECRET");
    expect(problems(productionEnv({ NEXT_PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" }))).toContain(
      "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    );
  });

  it("production refuses an http APP_URL", () => {
    const msg = problems(
      productionEnv({
        APP_URL: "http://desintotap.in",
        NEXT_PUBLIC_APP_URL: "http://desintotap.in",
        BETTER_AUTH_URL: "http://desintotap.in",
      }),
    );
    expect(msg).toContain("APP_URL: must use https in production");
  });

  it("production refuses the capture transport, a missing Resend key and every test override", () => {
    expect(problems(productionEnv({ EMAIL_TRANSPORT: "capture", EMAIL_CAPTURE_DIR: "/tmp/mail" }))).toContain(
      "EMAIL_TRANSPORT",
    );
    expect(problems(productionEnv({ RESEND_API_KEY: undefined }))).toContain("RESEND_API_KEY");
    expect(problems(productionEnv({ RESEND_WEBHOOK_SECRET: undefined }))).toContain("RESEND_WEBHOOK_SECRET: is required in production");
    expect(problems(productionEnv({ RESEND_WEBHOOK_SECRET: "not-a-signing-secret" }))).toContain("RESEND_WEBHOOK_SECRET");
    expect(problems(productionEnv({ TURNSTILE_SITEVERIFY_URL: "http://127.0.0.1:3199/siteverify" }))).toContain(
      "TURNSTILE_SITEVERIFY_URL",
    );
    expect(problems(productionEnv({ HIBP_API_URL: "http://127.0.0.1:3199/range/" }))).toContain("HIBP_API_URL");
  });

  it("production refuses TRUST_PROXY off or missing (every visitor would share Nginx's address)", () => {
    expect(problems(productionEnv({ TRUST_PROXY: "0" }))).toContain("TRUST_PROXY: must be 1 in production");
    expect(problems(productionEnv({ TRUST_PROXY: undefined }))).toContain("TRUST_PROXY: must be 1 in production");
  });

  it("production refuses the .env.example placeholder secrets", () => {
    const example = testEnv();
    const msg = problems(
      productionEnv({
        CARD_PEPPER: example.CARD_PEPPER,
        PRINT_FILE_KEY: example.PRINT_FILE_KEY,
      }),
    );
    expect(msg).toContain("CARD_PEPPER");
    expect(msg).toContain("PRINT_FILE_KEY");
  });

  it("test and development keep the seams", () => {
    const c = parseConfig(testEnv({ TURNSTILE_SITEVERIFY_URL: "http://127.0.0.1:3199/siteverify" }));
    expect(c.TURNSTILE_SITEVERIFY_URL).toBe("http://127.0.0.1:3199/siteverify");
  });

  it("checks that the URLs agree and the secrets differ", () => {
    expect(problems(productionEnv({ APP_HOSTNAME: "evil.example" }))).toContain("APP_HOSTNAME");
    expect(problems(productionEnv({ BETTER_AUTH_URL: "https://other.example" }))).toContain("BETTER_AUTH_URL");
    expect(problems(productionEnv({ APP_URL: "https://desintotap.in/app" }))).toContain("APP_URL");
    expect(problems(productionEnv({ APP_SECRET: "a".repeat(44) }))).toContain("must all be different");
  });

  it("PRINT_FILE_KEY must be 32 bytes", () => {
    expect(problems(productionEnv({ PRINT_FILE_KEY: Buffer.alloc(16, 1).toString("base64") }))).toContain("PRINT_FILE_KEY");
  });

  it("the migrator URL is read on its own", () => {
    expect(migratorDatabaseUrl({ MIGRATOR_DATABASE_URL: "postgres://m:p@127.0.0.1:5432/db" })).toContain("postgres://");
    expect(() => migratorDatabaseUrl({})).toThrow("MIGRATOR_DATABASE_URL");
  });
});
