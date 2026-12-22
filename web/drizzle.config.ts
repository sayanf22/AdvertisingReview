import { defineConfig } from "drizzle-kit";

/**
 * `npm run db:generate` writes SQL migrations for schema changes to drizzle/.
 * Hand-written SQL (triggers, grants, RLS, functions) goes in custom migrations:
 * `npx drizzle-kit generate --custom --name <name>`. Migrations are applied by `npm run db:migrate`
 * (scripts/migrate.ts), never by drizzle-kit, so no database credentials are needed here.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/server/db/schema.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
