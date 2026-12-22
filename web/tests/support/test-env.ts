import { readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

/**
 * Test environment built from web/.env.example, so the local placeholder secrets live in one file.
 * APP_ENV is `test`; callers override what they need (e.g. DATABASE_URL of the per-run database).
 */
export function testEnv(overrides: Record<string, string | undefined> = {}): Record<string, string> {
  const example = parseEnv(readFileSync(path.join(import.meta.dirname, "..", "..", ".env.example"), "utf8"));
  const env: Record<string, string | undefined> = { ...example, APP_ENV: "test", ...overrides };
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && e[1] !== ""));
}

/** Puts the test environment into process.env (call before the first `config()`). */
export function applyTestEnv(overrides: Record<string, string | undefined> = {}) {
  Object.assign(process.env, testEnv(overrides));
}
