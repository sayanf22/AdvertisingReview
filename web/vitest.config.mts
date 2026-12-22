import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Test projects (plan.md section 2):
 * - unit: pure server and shared code, no database.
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
    ],
  },
});
