/**
 * Local development database (part of `npm run db:up`, after docker compose).
 *
 * Creates or updates the fixed roles `dtt_migrator` and `dtt_app` with the passwords from
 * MIGRATOR_DATABASE_URL and DATABASE_URL in web/.env, and the database they name, owned by
 * dtt_migrator. Then `npm run db:migrate` applies the schema. Refuses anything but the local
 * container: production roles are created by deploy/setup-server.sh.
 */
import { APP_ROLE, MIGRATOR_ROLE, ensurePostgres, ident, withAdmin } from "../tests/support/pg-admin";

function parse(name: string, role: string) {
  const raw = process.env[name];
  if (!raw) return null;
  const url = new URL(raw);
  if (decodeURIComponent(url.username) !== role) throw new Error(`${name} must connect as ${role}`);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error(`${name} must point at the local container`);
  return { password: decodeURIComponent(url.password), database: decodeURIComponent(url.pathname.slice(1)) };
}

async function main() {
  if (!["development", "test"].includes(process.env.APP_ENV ?? "")) {
    console.log("dev-db: skipped (no web/.env with APP_ENV=development; copy .env.example to .env)");
    return;
  }
  const migrator = parse("MIGRATOR_DATABASE_URL", MIGRATOR_ROLE);
  const app = parse("DATABASE_URL", APP_ROLE);
  if (!migrator || !app) throw new Error("dev-db: DATABASE_URL and MIGRATOR_DATABASE_URL are required");
  if (migrator.database !== app.database) throw new Error("dev-db: both URLs must name the same database");

  await ensurePostgres();
  await withAdmin(async (c) => {
    for (const [role, password] of [
      [MIGRATOR_ROLE, migrator.password],
      [APP_ROLE, app.password],
    ] as const) {
      const exists = (await c.query("select 1 from pg_roles where rolname = $1", [role])).rowCount;
      await c.query(`${exists ? "alter" : "create"} role ${ident(c, role)} login password ${c.escapeLiteral(password)}`);
    }
    const db = ident(c, app.database);
    if (!(await c.query("select 1 from pg_database where datname = $1", [app.database])).rowCount) {
      await c.query(`create database ${db} owner ${MIGRATOR_ROLE}`);
    }
    await c.query(`revoke all on database ${db} from public`);
    await c.query(`grant connect on database ${db} to ${MIGRATOR_ROLE}, ${APP_ROLE}`);
  });
  console.log(`dev-db: database ${app.database} ready for ${MIGRATOR_ROLE} and ${APP_ROLE}; run npm run db:migrate`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
