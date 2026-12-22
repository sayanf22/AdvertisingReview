import type { TestProject } from "vitest/node";
import { createTestDatabase, dropTestDatabase } from "./pg-admin";

/** vitest `db` project: one fresh database per run, dropped afterwards. */
export default async function setup(project: TestProject) {
  const db = await createTestDatabase("dtt_test_db");
  project.provide("db", db);
  return async () => {
    await dropTestDatabase(db);
  };
}
