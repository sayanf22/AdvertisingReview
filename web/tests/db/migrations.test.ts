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

const NEW_INDEXES = [
  "scan_events_created_idx",
  "link_events_created_idx",
  "alert_events_created_idx",
  "qr_codes_batch_public_idx",
  "qr_codes_claim_id_idx",
  "qr_codes_sold_by_idx",
];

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

      const names = await withAdmin(async (c) => {
        const { rows } = await c.query<{ indexname: string }>(
          "select indexname from pg_indexes where schemaname = 'public' and indexname = any($1)",
          [NEW_INDEXES],
        );
        return rows.map((r) => r.indexname).sort();
      }, db.name);
      expect(names).toEqual([...NEW_INDEXES].sort());
    } finally {
      await rm(tmp, { recursive: true, force: true });
      await dropTestDatabase(db);
    }
  });
});
