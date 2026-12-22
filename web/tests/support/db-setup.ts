import { inject } from "vitest";
import { applyTestEnv } from "./test-env";

// Every db test file talks to the per-run database as dtt_app through the real config and pool.
applyTestEnv({ DATABASE_URL: inject("db").appUrl });
