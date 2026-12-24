import { sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { emailQuota } from "../db/schema";
import { LIMITS } from "../limits";

/**
 * Resend sending quota (https://resend.com/docs/api-reference/rate-limit): a 429 with
 * `daily_quota_exceeded` (free plan, 100 a day, resets at 00:00 UTC) or `monthly_quota_exceeded`
 * (resets at the billing date). Resend does not queue that email, so the worker keeps it and sends it
 * after the reset, without spending a retry, and every other email waits too instead of calling the API.
 *
 * One row per scope in email_quota. An episode lasts from the first quota error until an email goes
 * out again; the owner is alerted once per episode.
 */

export type QuotaScope = "daily" | "monthly";

/** When sending may try again after a quota error of this scope. */
export function resumeAt(scope: QuotaScope, now = Date.now()): Date {
  if (scope === "monthly") return new Date(now + LIMITS.email.monthlyProbeSeconds * 1000);
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1) + LIMITS.email.dailyResetMarginSeconds * 1000);
}

export type QuotaState = { pause: { scope: QuotaScope; until: Date } | null; ended: boolean };

/** The pause in force (latest end first), and whether an ended episode is waiting to be cleared. */
export async function quotaState(): Promise<QuotaState> {
  const rows = await withSystem((tx) => tx.select().from(emailQuota));
  if (rows.length === 0) return { pause: null, ended: false };
  const active = rows.filter((r) => r.pausedUntil.getTime() > Date.now()).sort((a, b) => b.pausedUntil.getTime() - a.pausedUntil.getTime())[0];
  return { pause: active ? { scope: active.scope as QuotaScope, until: active.pausedUntil } : null, ended: !active };
}

/**
 * Records a quota error: sending pauses until `until`. Returns `alert: true` only for the first error
 * of the episode (the caller alerts the owner once).
 */
export async function recordQuotaStop(scope: QuotaScope, until: Date): Promise<{ alert: boolean }> {
  return withSystem(async (tx) => {
    await tx
      .insert(emailQuota)
      .values({ scope, pausedUntil: until })
      .onConflictDoUpdate({ target: emailQuota.scope, set: { pausedUntil: until } });
    const claimed = await tx
      .update(emailQuota)
      .set({ alertedAt: sql`now()` })
      .where(sql`${emailQuota.scope} = ${scope} and ${emailQuota.alertedAt} is null`)
      .returning({ scope: emailQuota.scope });
    return { alert: claimed.length === 1 };
  });
}

/** An email went out after the pause: the episode is over (the next quota error alerts again). */
export async function clearQuotaStops(): Promise<void> {
  await withSystem((tx) => tx.delete(emailQuota).where(sql`${emailQuota.pausedUntil} <= now()`));
}

/** For the owner console: the pause in force and how many emails are waiting. */
export async function emailPauseInfo(): Promise<{ scope: QuotaScope; until: Date; waiting: number } | null> {
  const { pause } = await quotaState();
  if (!pause) return null;
  const res = await withSystem((tx) =>
    tx.execute<{ n: number }>(sql`select count(*)::int as n from pgboss.job where name = 'email.send' and state in ('created', 'retry')`),
  );
  return { ...pause, waiting: Number(res.rows[0]?.n ?? 0) };
}
