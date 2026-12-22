import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { config } from "../config";
import { log } from "../log";
import * as schema from "./schema";

/**
 * Lazy connection pool as dtt_app (DATABASE_URL). Nothing connects at import time, so `next build`
 * works without a database. Application code goes through src/server/db/context.ts
 * (withUser/withOwner/withSystem/withPublic), which sets the RLS context per transaction.
 */

export type Db = NodePgDatabase<typeof schema>;

type State = { pool?: pg.Pool; db?: Db };
// Kept on globalThis so `next dev` reloads do not open a new pool each time.
const state: State = ((globalThis as { __dttDb?: State }).__dttDb ??= {});

export function getPool(): pg.Pool {
  if (!state.pool) {
    const pool = new pg.Pool({
      connectionString: config().DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      // A runaway query or a forgotten open transaction cannot hold a connection for long.
      statement_timeout: 15_000,
      idle_in_transaction_session_timeout: 30_000,
      application_name: "designtotap",
    });
    pool.on("error", (error) => log.error("database pool error", { error }));
    state.pool = pool;
  }
  return state.pool;
}

export function getDb(): Db {
  state.db ??= drizzle(getPool(), { schema });
  return state.db;
}

/** Closes the pool (worker shutdown, tests). The next getDb() opens a new one. */
export async function closeDb() {
  const pool = state.pool;
  state.pool = undefined;
  state.db = undefined;
  await pool?.end();
}
