import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { PgBoss } from "pg-boss";

/**
 * Applies the schema as dtt_migrator (plan.md A4, D15). Used by scripts/migrate.ts and the test harness.
 *
 * 1. Drizzle SQL migrations from web/drizzle (each pending file once, in one transaction).
 * 2. pg-boss installs or upgrades its own schema `pgboss` (only this role has DDL rights; the web and
 *    worker processes start pg-boss with `migrate: false`).
 * 3. dtt_app gets DML on the pg-boss tables, now and for tables pg-boss creates later.
 *
 * Every step is idempotent: a second run changes nothing.
 */

export const MIGRATIONS_DIR = path.join(import.meta.dirname, "..", "..", "..", "drizzle");
export const PGBOSS_SCHEMA = "pgboss";

const PGBOSS_GRANTS = [
  `GRANT USAGE ON SCHEMA ${PGBOSS_SCHEMA} TO dtt_app`,
  `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${PGBOSS_SCHEMA} TO dtt_app`,
  `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${PGBOSS_SCHEMA} TO dtt_app`,
  `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${PGBOSS_SCHEMA} TO dtt_app`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA ${PGBOSS_SCHEMA} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO dtt_app`,
  `ALTER DEFAULT PRIVILEGES FOR ROLE dtt_migrator IN SCHEMA ${PGBOSS_SCHEMA} GRANT USAGE, SELECT ON SEQUENCES TO dtt_app`,
];

export type MigrationResult = { applied: number; total: number; pgBossVersion: number | null };

async function appliedCount(pool: pg.Pool) {
  const exists = await pool.query("select to_regclass('drizzle.__drizzle_migrations') is not null as ok");
  if (!exists.rows[0]?.ok) return 0;
  const { rows } = await pool.query<{ n: string }>("select count(*) as n from drizzle.__drizzle_migrations");
  return Number(rows[0]?.n ?? 0);
}

export async function runMigrations(migratorUrl: string): Promise<MigrationResult> {
  const pool = new pg.Pool({ connectionString: migratorUrl, max: 2, application_name: "designtotap-migrate" });
  try {
    const { rows } = await pool.query<{ role: string }>("select current_user as role");
    if (rows[0]?.role !== "dtt_migrator") {
      throw new Error(`migrations must run as dtt_migrator (connected as ${rows[0]?.role})`);
    }

    const before = await appliedCount(pool);
    await migrate(drizzle(pool), { migrationsFolder: MIGRATIONS_DIR });
    const total = await appliedCount(pool);

    const boss = new PgBoss({
      connectionString: migratorUrl,
      schema: PGBOSS_SCHEMA,
      migrate: true,
      supervise: false,
      schedule: false,
      max: 2,
      application_name: "designtotap-migrate",
    });
    let bossError: unknown;
    boss.on("error", (error: unknown) => {
      bossError ??= error;
    });
    await boss.start();
    await boss.stop({ graceful: false, close: true });
    if (bossError) throw bossError;

    for (const statement of PGBOSS_GRANTS) await pool.query(statement);
    const version = await pool.query<{ version: number }>(`select version from ${PGBOSS_SCHEMA}.version`);

    return { applied: total - before, total, pgBossVersion: version.rows[0]?.version ?? null };
  } finally {
    await pool.end();
  }
}
