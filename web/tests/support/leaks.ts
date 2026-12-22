import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { expect, inject } from "vitest";
import { withSystem } from "@/server/db/context";

/**
 * Plan section 14 / FEAT-002 acceptance: no log line and no pg-boss job row contains a plain
 * approval code, reset token, password or full email. Scans the server and worker logs, every
 * pgboss.job row (data and output) and the audit log for the given secrets.
 */
export async function expectNoLeaks(secrets: (string | undefined)[]) {
  const stack = inject("stack");
  const values = secrets.filter((s): s is string => !!s && s.length >= 4);
  const logs = [stack.serverLog, stack.workerLog].map((file) => readFileSync(file, "utf8")).join("\n");
  const rows = await withSystem(async (tx) => {
    const jobs = await tx.execute<{ t: string }>(sql`select coalesce(data::text, '') || ' ' || coalesce(output::text, '') as t from pgboss.job`);
    const audits = await tx.execute<{ t: string }>(sql`select coalesce(target, '') || ' ' || meta::text as t from audit_log`);
    return [...jobs.rows, ...audits.rows].map((r) => r.t).join("\n");
  });
  const leaked = values.filter((s) => logs.includes(s) || rows.includes(s));
  expect(leaked, "secrets found in logs or job rows").toEqual([]);
}
