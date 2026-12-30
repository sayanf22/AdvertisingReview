import { sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { addDays, ANALYTICS_TIME_ZONE, shopDay } from "./time";

/**
 * Worker jobs for analytics (plan section 10, D7):
 *
 * - analytics.rollup (nightly): per user and shop day, the counts of scans, taps, shared-link views,
 *   unique visitors, clicks and alerts go into daily_stats. Idempotent upsert, recomputed from the raw
 *   events: it redoes the last rolled-up day and every day after it up to yesterday (or, the first time,
 *   every day that still has raw events).
 * - events.purge (daily): raw scan, click and alert events older than 90 days are deleted; daily_stats
 *   stays.
 * - salts.rotate (daily): visitor-hash salts older than 2 days are deleted, so no hash can be linked to
 *   a later day's hash.
 */

export const RAW_EVENT_DAYS = 90;
export const SALT_KEEP_DAYS = 2;

export async function rollupAnalytics(now = new Date()): Promise<{ from: string | null; to: string; rows: number }> {
  const yesterday = addDays(shopDay(now), -1);
  const oldest = addDays(shopDay(now), -RAW_EVENT_DAYS);
  return withSystem(async (tx) => {
    const tz = ANALYTICS_TIME_ZONE;
    const local = sql.raw(`(created_at at time zone '${tz}')::date`);
    // min(created_at) first, then the conversion (monotonic, same day): the created_at index answers it.
    const firstDay = sql.raw(`(min(created_at) at time zone '${tz}')::date`);
    const [bounds] = (
      await tx.execute<{ last: string | null; first: string | null }>(sql`
        select (select to_char(max(day), 'YYYY-MM-DD') from daily_stats) as last,
               (select to_char(min(d), 'YYYY-MM-DD') from (
                  select ${firstDay} as d from scan_events
                  union all select ${firstDay} from link_events
                  union all select ${firstDay} from alert_events) m) as first`)
    ).rows;
    let from = bounds?.last ? addDays(bounds.last, -1) : bounds?.first ?? null;
    if (!from) return { from: null, to: yesterday, rows: 0 };
    if (from < oldest) from = oldest;
    if (from > yesterday) return { from, to: yesterday, rows: 0 };

    const startTs = sql`(${from}::date::timestamp at time zone ${tz})`;
    const endTs = sql`((${yesterday}::date + 1)::timestamp at time zone ${tz})`;
    const res = await tx.execute(sql`
      with s as (
        select user_id, ${local} as day,
               count(*) filter (where medium = 'qr') as qr,
               count(*) filter (where medium = 'nfc') as nfc,
               count(*) filter (where medium = 'link') as link,
               count(distinct visitor_hash) as visitors
        from scan_events where created_at >= ${startTs} and created_at < ${endTs}
        group by 1, 2
      ),
      c as (
        select user_id, ${local} as day, count(*) as clicks
        from link_events where created_at >= ${startTs} and created_at < ${endTs}
        group by 1, 2
      ),
      a as (
        select user_id, ${local} as day, count(*) as alerts
        from alert_events where created_at >= ${startTs} and created_at < ${endTs}
        group by 1, 2
      ),
      k as (
        select user_id, day from s union select user_id, day from c union select user_id, day from a
      )
      insert into daily_stats (profile_id, user_id, day, views, visitors, qr_scans, nfc_taps, link_views, clicks, alerts)
      select p.id, k.user_id, k.day,
             coalesce(s.qr, 0) + coalesce(s.nfc, 0) + coalesce(s.link, 0),
             coalesce(s.visitors, 0), coalesce(s.qr, 0), coalesce(s.nfc, 0), coalesce(s.link, 0),
             coalesce(c.clicks, 0), coalesce(a.alerts, 0)
      from k
      join profiles p on p.user_id = k.user_id
      left join s on s.user_id = k.user_id and s.day = k.day
      left join c on c.user_id = k.user_id and c.day = k.day
      left join a on a.user_id = k.user_id and a.day = k.day
      on conflict (profile_id, day) do update set
        user_id = excluded.user_id, views = excluded.views, visitors = excluded.visitors,
        qr_scans = excluded.qr_scans, nfc_taps = excluded.nfc_taps, link_views = excluded.link_views,
        clicks = excluded.clicks, alerts = excluded.alerts`);
    return { from, to: yesterday, rows: res.rowCount ?? 0 };
  });
}

export async function purgeEvents(): Promise<{ scans: number; clicks: number; alerts: number }> {
  const age = `${RAW_EVENT_DAYS} days`;
  return withSystem(async (tx) => {
    const scans = await tx.execute(sql`delete from scan_events where created_at < now() - ${age}::interval`);
    const clicks = await tx.execute(sql`delete from link_events where created_at < now() - ${age}::interval`);
    const alerts = await tx.execute(sql`delete from alert_events where created_at < now() - ${age}::interval`);
    return { scans: scans.rowCount ?? 0, clicks: clicks.rowCount ?? 0, alerts: alerts.rowCount ?? 0 };
  });
}

export async function rotateSalts(now = new Date()): Promise<{ deleted: number }> {
  const keepFrom = addDays(shopDay(now), -(SALT_KEEP_DAYS - 1));
  const res = await withSystem((tx) => tx.execute(sql`delete from daily_salts where day < ${keepFrom}::date`));
  return { deleted: res.rowCount ?? 0 };
}
