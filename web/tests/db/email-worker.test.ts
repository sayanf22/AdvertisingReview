import { sql } from "drizzle-orm";
import type { Job } from "pg-boss";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { emailQuota, emailSuppressions } from "@/server/db/schema";
import { sealEmail, type SealedJob } from "@/server/email/queue";
import { resumeAt } from "@/server/email/quota";
import { QuotaEmailError, TransientEmailError, type EmailTransport, type OutgoingEmail } from "@/server/email/transport";
import { sendOne, type SendDeps } from "@/worker/jobs/email";

/**
 * The email worker against the real database with a stand-in transport: Resend's quota 429s pause
 * sending until the reset without spending retries (the email is queued again for that time), the
 * owner is alerted once per pause, and addresses that bounced or complained are skipped.
 */

afterAll(closeDb);

let n = 0;
function job(to = "buyer@example.test"): Job<SealedJob> {
  n++;
  return { id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name: "email.send", data: sealEmail({ kind: "welcome", to, data: {} }) } as Job<SealedJob>;
}

function harness(answers: (Error | null)[]) {
  const sent: OutgoingEmail[] = [];
  const deferred: Date[] = [];
  const alerts: string[] = [];
  const transport: EmailTransport = {
    async send(message) {
      const next = answers.shift();
      if (next) throw next;
      sent.push(message);
      return { providerId: "test" };
    },
  };
  const deps: SendDeps = {
    transport: () => transport,
    defer: async (_data, startAfter) => {
      deferred.push(startAfter);
    },
    alert: (scope) => alerts.push(scope),
  };
  return { deps, sent, deferred, alerts };
}

beforeEach(async () => {
  await withSystem(async (tx) => {
    await tx.delete(emailQuota);
    await tx.delete(emailSuppressions);
  });
});

describe("email worker: Resend quota", () => {
  it("a daily quota 429 defers the email to after 00:00 UTC, pauses the rest without calling Resend, alerts once", async () => {
    const h = harness([new QuotaEmailError("daily")]);
    const first = await sendOne(job(), h.deps);
    expect(first).toMatchObject({ status: "completed", output: { result: "deferred", scope: "daily" } });
    const until = resumeAt("daily");
    expect(h.deferred).toHaveLength(1);
    expect(Math.abs(h.deferred[0]!.getTime() - until.getTime())).toBeLessThan(5_000);
    expect(h.alerts).toEqual(["daily"]);

    // While paused, nothing reaches Resend and no retry is spent.
    for (let i = 0; i < 3; i++) {
      const later = await sendOne(job(), h.deps);
      expect(later).toMatchObject({ status: "completed", output: { result: "deferred" } });
    }
    expect(h.sent).toHaveLength(0);
    expect(h.deferred).toHaveLength(4);
    expect(h.alerts).toEqual(["daily"]);

    // The reset passes: the next email goes out and the pause is over.
    await withSystem((tx) => tx.update(emailQuota).set({ pausedUntil: sql`now() - interval '1 second'` }));
    expect(await sendOne(job(), h.deps)).toMatchObject({ status: "completed", output: { result: "sent" } });
    expect(h.sent).toHaveLength(1);
    expect(await withSystem((tx) => tx.select().from(emailQuota))).toHaveLength(0);

    // A new quota error later is a new pause, with its own alert.
    const again = harness([new QuotaEmailError("daily")]);
    await sendOne(job(), again.deps);
    expect(again.alerts).toEqual(["daily"]);
  });

  it("a monthly quota 429 probes again in 6 hours; still over: pause again, no second alert", async () => {
    const h = harness([new QuotaEmailError("monthly"), new QuotaEmailError("monthly")]);
    await sendOne(job(), h.deps);
    expect(Math.abs(h.deferred[0]!.getTime() - (Date.now() + 6 * 3600_000))).toBeLessThan(5_000);
    await withSystem((tx) => tx.update(emailQuota).set({ pausedUntil: sql`now() - interval '1 second'` }));
    await sendOne(job(), h.deps);
    expect(h.deferred).toHaveLength(2);
    expect(h.alerts).toEqual(["monthly"]);
    const [row] = await withSystem((tx) => tx.select().from(emailQuota));
    expect(row!.pausedUntil.getTime()).toBeGreaterThan(Date.now() + 5 * 3600_000);
  });

  it("other failures are retried by pg-boss as before (rate limit, 5xx)", async () => {
    const h = harness([new TransientEmailError("resend rate_limit_exceeded (429)")]);
    expect(await sendOne(job(), h.deps)).toMatchObject({ status: "failed", output: { result: "retry" } });
    expect(h.deferred).toHaveLength(0);
    expect(await withSystem((tx) => tx.select().from(emailQuota))).toHaveLength(0);
  });
});

describe("email worker: Gaadi Hatao alerts", () => {
  function alertJob(minutesAgo: number): Job<SealedJob> {
    n++;
    const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const data = sealEmail({ kind: "vehicle_alert", to: "car-owner@example.test", data: { message: "Gaadi ki lights on hain", plate: "TR 01 AB 1234", at } });
    return { id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name: "email.send", data } as Job<SealedJob>;
  }

  it("sends a fresh alert and drops one that waited more than an hour (quota pause, retries)", async () => {
    const h = harness([]);
    expect(await sendOne(alertJob(2), h.deps)).toMatchObject({ status: "completed", output: { result: "sent" } });
    expect(await sendOne(alertJob(61), h.deps)).toMatchObject({ status: "completed", output: { result: "stale" } });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toMatchObject({ kind: "vehicle_alert", to: "car-owner@example.test", subject: "Gaadi Hatao alert for TR 01 AB 1234" });
    expect(h.sent[0]!.text).toContain('"Gaadi ki lights on hain"');
  });

  it("a stale alert is dropped even while sending is paused, so it doesn't wait for the reset", async () => {
    await withSystem((tx) => tx.insert(emailQuota).values({ scope: "daily", pausedUntil: new Date(Date.now() + 3600_000) }));
    const h = harness([]);
    expect(await sendOne(alertJob(90), h.deps)).toMatchObject({ status: "completed", output: { result: "stale" } });
    expect(h.deferred).toHaveLength(0);
  });
});

describe("email worker: bounced and complained addresses", () => {
  it("skips an address on the suppression list, in any letter case", async () => {
    await withSystem((tx) => tx.insert(emailSuppressions).values({ email: "Gone@Example.test", reason: "bounce" }));
    const h = harness([]);
    expect(await sendOne(job("gone@example.test"), h.deps)).toMatchObject({ status: "completed", output: { result: "suppressed" } });
    expect(await sendOne(job("other@example.test"), h.deps)).toMatchObject({ status: "completed", output: { result: "sent" } });
    expect(h.sent.map((m) => m.to)).toEqual(["other@example.test"]);
  });
});
