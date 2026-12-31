import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, runMigrations } from "@/server/db/migrate";
import { createTestDatabase, dropTestDatabase, withAdmin } from "../support/pg-admin";

/**
 * The newest migration applies on top of the previous release's schema (a release migrates an existing
 * database; rollback switches code only, so the previous release must keep working on the new schema).
 */

const NEW_TABLES = ["console_invites", "console_otps", "console_settings"];
const NEW_TRIGGERS = ["console_seat_guard"];

type Journal = { entries: { tag: string }[] };

describe("migrations", () => {
  it("the newest migration applies to a database at the previous release", async () => {
    const db = await createTestDatabase("dtt_test_mig");
    const tmp = await mkdtemp(path.join(os.tmpdir(), "dtt-migrations-"));
    try {
      await cp(MIGRATIONS_DIR, tmp, { recursive: true });
      const journalPath = path.join(tmp, "meta", "_journal.json");
      const journal = JSON.parse(await readFile(journalPath, "utf8")) as Journal;
      journal.entries = journal.entries.slice(0, -1);
      await writeFile(journalPath, JSON.stringify(journal));

      const pool = new pg.Pool({ connectionString: db.migratorUrl, max: 1 });
      try {
        await migrate(drizzle(pool), { migrationsFolder: tmp });
      } finally {
        await pool.end();
      }

      const result = await runMigrations(db.migratorUrl);
      expect(result.applied).toBe(1);

      const found = await withAdmin(async (c) => {
        const tables = await c.query<{ tablename: string }>(
          "select tablename from pg_tables where schemaname = 'public' and tablename = any($1)",
          [NEW_TABLES],
        );
        const triggers = await c.query<{ tgname: string }>(
          "select tgname from pg_trigger where tgrelid = 'public.users'::regclass and tgname = any($1)",
          [NEW_TRIGGERS],
        );
        const settings = await c.query<{ max_admins: number; max_superadmins: number }>(
          "select max_admins, max_superadmins from console_settings",
        );
        return {
          tables: tables.rows.map((r) => r.tablename).sort(),
          triggers: triggers.rows.map((r) => r.tgname),
          settings: settings.rows,
        };
      }, db.name);
      expect(found.tables).toEqual([...NEW_TABLES].sort());
      expect(found.triggers).toEqual(NEW_TRIGGERS);
      expect(found.settings).toEqual([{ max_admins: 2, max_superadmins: 2 }]);
    } finally {
      await rm(tmp, { recursive: true, force: true });
      await dropTestDatabase(db);
    }
  });
});
