import { defineConfig, devices } from "@playwright/test";

/** `npm run guide:capture`: records the in-app guide screens against the same stack as the browser tests. */
export default defineConfig({
  testDir: "tests/guide",
  testMatch: "**/*.guide.ts",
  globalSetup: "./tests/e2e/global-setup.ts",
  workers: 1,
  retries: 0,
  timeout: 900_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:3100", actionTimeout: 30_000, navigationTimeout: 60_000 },
});