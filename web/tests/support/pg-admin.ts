import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import pg from "pg";

/**
 * Superuser helpers for the local test PostgreSQL (docker-compose.yml, 127.0.0.1:54329).
 *
 * Each test run gets its own database and its own two login roles with random passwords. The login
 * roles are members of the fixed roles the migrations grant to (`dtt_migrator`, `dtt_app`) and switch
 * to them at connect time (`options=-c role=…`), so every query runs as exactly `dtt_migrator` or
 * `dtt_app`, as in production, and the fixed roles' own passwords (used by `npm run dev`) are never
 * touched.
 */

export const WEB_DIR = path.join(import.meta.dirname, "..", "..");

/** Local test container only (same default as docker-compose.yml and .env.example). */
const DEFAULT_ADMIN_URL = "postgres://postgres:insecure-local-admin-password@127.0.0.1:54329/postgres";

export const MIGRATOR_ROLE = "dtt_migrator";
export const APP_ROLE = "dtt_app";

export function adminUrl(database?: string) {
  const url = new URL(process.env.PG_ADMIN_URL || DEFAULT_ADMIN_URL);
  if (database) url.pathname = `/${database}`;
  return url.toString();
}

const IDENT = /^[a-z_][a-z0-9_]{0,62}$/;

export function ident(client: pg.Client, name: string) {
  if (!IDENT.test(name)) throw new Error(`unsafe identifier: ${name}`);
  return client.escapeIdentifier(name);
}

export async function withAdmin<T>(fn: (client: pg.Client) => Promise<T>, database?: string): Promise<T> {
  const client = new pg.Client({ connectionString: adminUrl(database) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Fails with a clear message when the container is not running, after trying to start it once. */
export async function ensurePostgres() {
  const ping = () => withAdmin((c) => c.query("select 1"));
  try {
    await ping();
  } catch {
    execFileSync("docker", ["compose", "up", "-d", "--wait"], { cwd: WEB_DIR, stdio: "inherit" });
    try {
      await ping();
    } catch (error) {
      throw new Error(`PostgreSQL is not reachable at ${new URL(adminUrl()).host}. Run \`npm run db:up\`. (${error})`);
    }
  }
}

/** The fixed roles the migrations grant to. Created without login if missing; never altered here. */
export async function ensureBaseRoles(client: pg.Client) {
  for (const role of [MIGRATOR_ROLE, APP_ROLE]) {
    const { rowCount } = await client.query("select 1 from pg_roles where rolname = $1", [role]);
    if (!rowCount) await client.query(`create role ${ident(client, role)} nologin`);
  }
}

export type TestDatabase = {
  name: string;
  /** Connects as dtt_migrator (schema owner). */
  migratorUrl: string;
  /** Connects as dtt_app (DML only, RLS applies), like the web and worker processes. */
  appUrl: string;
  /** Superuser connection to this database (fixtures that need it, inspection). */
  adminUrl: string;
};

function roleUrl(login: string, password: string, database: string, role: string) {
  const url = new URL(adminUrl(database));
  url.username = login;
  url.password = password;
  url.searchParams.set("options", `-c role=${role}`);
  return url.toString();
}

/** Fresh database `<prefix>_<time>_<rand>` owned by dtt_migrator, plus per-run login roles. */
export async function createTestDatabase(prefix = "dtt_test"): Promise<TestDatabase> {
  await ensurePostgres();
  const name = `${prefix}_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const logins = { migrator: `${name}_m`, app: `${name}_a` };
  const passwords = { migrator: randomBytes(24).toString("hex"), app: randomBytes(24).toString("hex") };

  await withAdmin(async (c) => {
    await ensureBaseRoles(c);
    await c.query(`create role ${ident(c, logins.migrator)} login password ${c.escapeLiteral(passwords.migrator)} in role ${MIGRATOR_ROLE}`);
    await c.query(`create role ${ident(c, logins.app)} login password ${c.escapeLiteral(passwords.app)} in role ${APP_ROLE}`);
    await c.query(`create database ${ident(c, name)} owner ${MIGRATOR_ROLE}`);
    await c.query(`revoke all on database ${ident(c, name)} from public`);
    await c.query(`grant connect on database ${ident(c, name)} to ${MIGRATOR_ROLE}, ${APP_ROLE}`);
  });

  return {
    name,
    migratorUrl: roleUrl(logins.migrator, passwords.migrator, name, MIGRATOR_ROLE),
    appUrl: roleUrl(logins.app, passwords.app, name, APP_ROLE),
    adminUrl: adminUrl(name),
  };
}

/**
 * Console seat caps of one test database (console_settings, drizzle/0013). The test setups raise them to
 * 1000 because every test file makes its own fixture owners in the one shared database; the cap tests set
 * them to 2 for their own duration. As the superuser: dtt_app can only read the table.
 */
export async function setConsoleCaps(database: string, admins: number, superadmins: number) {
  await withAdmin(
    (c) => c.query("update console_settings set max_admins = $1, max_superadmins = $2 where id = 1", [admins, superadmins]),
    database,
  );
}

export async function dropTestDatabase(db: Pick<TestDatabase, "name">) {
  await withAdmin(async (c) => {
    await c.query(`drop database if exists ${ident(c, db.name)} with (force)`);
    for (const suffix of ["_m", "_a"]) await c.query(`drop role if exists ${ident(c, `${db.name}${suffix}`)}`);
  });
}
