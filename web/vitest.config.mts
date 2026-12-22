import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Test projects (plan.md section 2):
 * - unit: pure server and shared code, no database.
 * - db:   SQL behaviour against a fresh PostgreSQL 19 database per run (npm run db:up), as dtt_app.
 * - api:  the real app (next build + next start) and worker against PostgreSQL.
 * db and api run their files one at a time: they share one database and one app.
 */
export default defineConfig({
  resolve: { alias: { "@": path.join(import.meta.dirname, "src") } },
  test: {
    passWithNoTests: true,
    projects: [
      {
        extends: true,
        test: { name: "unit", include: ["tests/unit/**/*.test.ts"], environment: "node" },
      },
      {
        extends: true,
        test: {
          name: "db",
          include: ["tests/db/**/*.test.ts"],
          environment: "node",
          globalSetup: ["tests/support/db-global-setup.ts"],
          setupFiles: ["tests/support/db-setup.ts"],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        extends: true,
        test: {
          name: "api",
          include: ["tests/api/**/*.test.ts"],
          environment: "node",
          globalSetup: ["tests/support/api-global-setup.ts"],
          setupFiles: ["tests/support/api-setup.ts"],
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 600_000,
        },
      },
    ],
  },
});
