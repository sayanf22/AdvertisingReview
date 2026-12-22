import { PgBoss, type Queue } from "pg-boss";
import { config } from "./config";
import { log } from "./log";

/** Same schema the migration installs (src/server/db/migrate.ts PGBOSS_SCHEMA). Not imported from
 *  there: that module resolves the migrations folder at import time, which the Next bundle can't. */
const PGBOSS_SCHEMA = "pgboss";

/**
 * pg-boss for the web process (producer) and the worker (D3, D15). The schema is installed by the
 * migration script as dtt_migrator; these instances run as dtt_app with `migrate: false`.
 *
 * Do not enable `persistQueueStats` or partitioned queues: both create tables (DDL), which dtt_app
 * cannot do.
 */

type State = { boss?: PgBoss; starting?: Promise<PgBoss>; queues: Set<string> };
const state: State = ((globalThis as { __dttBoss?: State }).__dttBoss ??= { queues: new Set() });

/** Options for a worker-side instance (supervision on, so completed jobs are deleted on time). */
export function workerBossOptions() {
  return {
    connectionString: config().DATABASE_URL,
    schema: PGBOSS_SCHEMA,
    migrate: false,
    createSchema: false,
    supervise: true,
    schedule: true,
    // REINDEX needs index ownership (dtt_migrator); dtt_app only does DML.
    reindex: false,
    persistQueueStats: false,
    max: 4,
    application_name: "designtotap-worker",
  } as const;
}

/** The producer used to send jobs from request handlers (no supervision, no scheduling). */
export async function getBoss(): Promise<PgBoss> {
  if (state.boss) return state.boss;
  state.starting ??= (async () => {
    const boss = new PgBoss({
      connectionString: config().DATABASE_URL,
      schema: PGBOSS_SCHEMA,
      migrate: false,
      createSchema: false,
      supervise: false,
      schedule: false,
      reindex: false,
      persistQueueStats: false,
      max: 3,
      application_name: "designtotap-web",
    });
    boss.on("error", (error: unknown) => log.error("pg-boss error", { error }));
    await boss.start();
    state.boss = boss;
    return boss;
  })().catch((error) => {
    state.starting = undefined;
    throw error;
  });
  return state.starting;
}

/** The worker hands in its own started instance so jobs it sends use the same pool. */
export function shareBoss(boss: PgBoss) {
  state.boss = boss;
  state.starting = Promise.resolve(boss);
}

/** Creates the queue once per process (createQueue is ON CONFLICT DO NOTHING). */
export async function ensureQueue(boss: PgBoss, name: string, options: Omit<Queue, "name">) {
  if (state.queues.has(name)) return;
  await boss.createQueue(name, options);
  state.queues.add(name);
}

export async function stopBoss() {
  const boss = state.boss;
  state.boss = undefined;
  state.starting = undefined;
  state.queues.clear();
  await boss?.stop({ graceful: true, close: true });
}
