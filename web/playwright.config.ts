import { defineConfig, devices } from "@playwright/test";

/**
 * Browser E2E against the real production build (plan.md E7): the global setup starts the same stack as
 * the API tests (fresh PostgreSQL 19 database, migrations, `next build`, `next start` on :3100, the
 * pg-boss worker, emails captured to files, Turnstile and HIBP served by a local stub) and stops it
 * afterwards. Tests share one app and one database, so they run one at a time.
 */
export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
