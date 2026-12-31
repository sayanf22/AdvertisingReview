import type { TestProject } from "vitest/node";
import { runMigrations } from "../../src/server/db/migrate";
import { createTestDatabase, dropTestDatabase, setConsoleCaps } from "./pg-admin";

/** vitest `db` project: one fresh, fully migrated database per run, dropped afterwards. */
export default async function setup(project: TestProject) {
  const db = await createTestDatabase("dtt_test_db");
  try {
    await runMigrations(db.migratorUrl);
    await setConsoleCaps(db.name, 1000, 1000);
  } catch (error) {
    await dropTestDatabase(db);
    throw error;
  }
  project.provide("db", db);
  return async () => {
    await dropTestDatabase(db);
  };
}
