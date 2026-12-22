import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { EMAIL_QUEUE, queueEmail } from "@/server/email/queue";
import { uniqueEmail } from "../support/fixtures";
import { expectNoLeaks } from "../support/leaks";
import { waitForMail } from "../support/mailbox";

afterAll(async () => {
  await stopBoss();
});

describe("email: queued, encrypted, sent by the worker", () => {
  const to = uniqueEmail("mail");
  const code = "905127";

  it("the worker sends a queued email and the capture file has it", async () => {
    const jobId = await queueEmail("approval_code", to, { code, name: "Rakesh" });
    expect(jobId).toBeTruthy();
    const mail = await waitForMail(to, "approval_code");
    expect(mail.id).toBe(jobId);
    expect(mail.subject).toContain("approved");
    expect(mail.text).toContain(`Sign in and enter this code: ${code}`);
    expect(mail.from).toContain("Designtotap");
  });

  it("job rows hold only the sealed payload and status words", async () => {
    const rows = await withSystem((tx) =>
      tx.execute<{ data: string; output: string | null; state: string }>(
        sql`select data::text as data, output::text as output, state::text as state from pgboss.job where name = ${EMAIL_QUEUE}`,
      ),
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const row of rows.rows) {
      expect(row.data).toMatch(/^\{"p": "[A-Za-z0-9+/=]+", "v": 1\}$/);
    }
    await expectNoLeaks([code, to]);
  });

  it("the queue deletes completed jobs after an hour and retries with backoff", async () => {
    const q = await withSystem((tx) =>
      tx.execute<{ deletion_seconds: number; retry_limit: number; retry_backoff: boolean }>(
        sql`select deletion_seconds, retry_limit, retry_backoff from pgboss.queue where name = ${EMAIL_QUEUE}`,
      ),
    );
    expect(q.rows[0]).toMatchObject({ deletion_seconds: 3600, retry_backoff: true });
    expect(q.rows[0]!.retry_limit).toBeGreaterThan(0);
  });
});
