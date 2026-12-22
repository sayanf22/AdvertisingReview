/**
 * `npm run db:migrate`: applies migrations as dtt_migrator using MIGRATOR_DATABASE_URL only
 * (production: /etc/designtotap/migrate.env, loaded by deploy/release.sh; locally: web/.env).
 */
import { migratorDatabaseUrl } from "@/server/config";
import { runMigrations } from "@/server/db/migrate";

async function main() {
  const result = await runMigrations(migratorDatabaseUrl());
  console.log(
    `db:migrate: ${result.applied} new migration(s) applied, ${result.total} in total; pg-boss schema version ${result.pgBossVersion}`,
  );
}

main().catch((error) => {
  // The message names what failed; connection strings are never printed.
  console.error(`db:migrate failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
