import { and, eq, sql } from "drizzle-orm";
import type { Analytics, RangeDays } from "@/lib/analytics";
import type { Profile, ProfileLink } from "@/lib/types";
import { withOwner, withUser, type Tx } from "../db/context";
import { profiles, users } from "../db/schema";
import { addDays, ANALYTICS_TIME_ZONE, shopDay } from "./time";

/**
 * GET /api/me/analytics?days=7|30|90 (sec doc 6c, plan section 10, D7): the signed-in user's own numbers
 * in exactly the `Analytics` shape of src/lib/analytics.ts. Runs in withUser, so RLS limits every row to
 * this user even if a filter were missing.
 *
 * Per day: the nightly roll-up (daily_stats) when the day has one, otherwise the raw events (today, and
 * any day the worker has not rolled up yet). Raw events are kept 90 days, so the per-link, device, hour
 * and alert breakdowns of the selected range come from them; the previous period for `change` (up to 180
 * days back) comes from the roll-ups.
 *
 * What is counted (plan section 10): views = QR scans + NFC taps + shared-link views; visitors = unique
 * visitors per day (summed over the days); clicks = https buttons through /go (exact) plus phone and
 * email buttons from the page beacon (approximate, recognisable by their kind).
 */

type Day = { day: string; qr: number; nfc: number; link: number; visitors: number; clicks: number; alerts: number };
/** The page fields the report reads (links for the per-link clicks, vehicle messages for the alerts). */
type PageFields = { kind: Profile["kind"] | null; links: ProfileLink[] | null; messages: string[] | null };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "7 Dec" for 2026-12-07 (the chart labels). */
export const dayLabel = (day: string) => `${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const label = dayLabel;
const n = (v: unknown) => Number(v ?? 0);

/** Percent change, one decimal; 0 → something counts as +100 %. */
export function percentChange(current: number, previous: number): number {
  if (previous === 0) return current === 0 ? 0 : 100;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Local midnight of a shop day as a timestamptz expression. */
export const startOf = (day: string) => sql`(${day}::date::timestamp at time zone ${ANALYTICS_TIME_ZONE})`;
/** The shop day of a timestamptz column, as a date. */
export const localDay = (column: string) => sql.raw(`(${column} at time zone '${ANALYTICS_TIME_ZONE}')::date`);

/** The signed-in user's own numbers (GET /api/me/analytics). */
export function analyticsFor(userId: string, days: RangeDays, now = new Date()): Promise<Analytics> {
  return withUser(userId, (tx) => buildAnalytics(tx, userId, days, now));
}

/**
 * The owner's view of one shop's numbers (GET /api/owner/users/{id}/analytics): the same report, read
 * in the owner context. Null for an unknown id or an account that isn't a shop (role `user`).
 */
export function ownerAnalyticsFor(userId: string, days: RangeDays, now = new Date()): Promise<Analytics | null> {
  return withOwner(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), eq(users.role, "user")));
    return user ? buildAnalytics(tx, userId, days, now) : null;
  });
}

/** One account's report, in the transaction of the caller's context (every query filters by `userId`). */
export async function buildAnalytics(tx: Tx, userId: string, days: RangeDays, now: Date): Promise<Analytics> {
  const today = shopDay(now);
  const start = addDays(today, -(days - 1));
  const prevStart = addDays(start, -days);
  const end = startOf(addDays(today, 1));

  // Only the page fields the report uses (the published page, or the draft before the first publish).
  const [profile] = await tx
    .select({
      page: sql<PageFields | null>`(select case when p is null then null else jsonb_build_object('kind', p->'kind', 'links', p->'links', 'messages', p->'vehicle'->'messages') end
        from (select coalesce(${profiles.published}, ${profiles.draft}) as p) x)`,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId));

  const perDay = await tx.execute<{ day: string; qr: number; nfc: number; link: number; visitors: number; clicks: number; alerts: number }>(sql`
    with days as (
      select d::date as day from generate_series(${prevStart}::date, ${today}::date, interval '1 day') d
    ),
    s as (
      select ${localDay("created_at")} as day,
             count(*) filter (where medium = 'qr') as qr,
             count(*) filter (where medium = 'nfc') as nfc,
             count(*) filter (where medium = 'link') as link,
             count(distinct visitor_hash) as visitors
      from scan_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(prevStart)} and created_at < ${end}
      group by 1
    ),
    c as (
      select ${localDay("created_at")} as day, count(*) as clicks
      from link_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(prevStart)} and created_at < ${end}
      group by 1
    ),
    a as (
      select ${localDay("created_at")} as day, count(*) as alerts
      from alert_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(prevStart)} and created_at < ${end}
      group by 1
    ),
    st as (
      select * from daily_stats where user_id = ${userId}::uuid and day between ${prevStart}::date and ${today}::date
    )
    select to_char(days.day, 'YYYY-MM-DD') as day,
           case when st.day is not null then st.qr_scans else coalesce(s.qr, 0) end as qr,
           case when st.day is not null then st.nfc_taps else coalesce(s.nfc, 0) end as nfc,
           case when st.day is not null then st.link_views else coalesce(s.link, 0) end as link,
           case when st.day is not null then st.visitors else coalesce(s.visitors, 0) end as visitors,
           case when st.day is not null then st.clicks else coalesce(c.clicks, 0) end as clicks,
           case when st.day is not null then st.alerts else coalesce(a.alerts, 0) end as alerts
    from days
    left join st on st.day = days.day
    left join s on s.day = days.day
    left join c on c.day = days.day
    left join a on a.day = days.day
    order by days.day`);
  const rows: Day[] = perDay.rows.map((r) => ({ day: r.day, qr: n(r.qr), nfc: n(r.nfc), link: n(r.link), visitors: n(r.visitors), clicks: n(r.clicks), alerts: n(r.alerts) }));
  const current = rows.filter((r) => r.day >= start);
  const previous = rows.filter((r) => r.day < start);

  const sum = (list: Day[], pick: (d: Day) => number) => list.reduce((acc, d) => acc + pick(d), 0);
  const views = (d: Day) => d.qr + d.nfc + d.link;

  const [byLink, byDevice, byHour, byAlert] = await Promise.all([
    tx.execute<{ link_id: string; clicks: number }>(sql`
      select link_id, count(*) as clicks from link_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(start)} and created_at < ${end}
      group by 1`),
    tx.execute<{ device: string; views: number }>(sql`
      select device_class as device, count(*) as views from scan_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(start)} and created_at < ${end}
      group by 1`),
    tx.execute<{ hour: number; views: number }>(sql`
      select extract(hour from created_at at time zone ${ANALYTICS_TIME_ZONE})::int as hour, count(*) as views from scan_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(start)} and created_at < ${end}
      group by 1`),
    tx.execute<{ message_index: number; alerts: number }>(sql`
      select message_index, count(*) as alerts from alert_events
      where user_id = ${userId}::uuid and created_at >= ${startOf(start)} and created_at < ${end}
      group by 1`),
  ]);

  const page = profile?.page ?? null;
  const clicksByLink = new Map(byLink.rows.map((r) => [r.link_id, n(r.clicks)]));
  const links = (page?.links ?? [])
    .map((l) => ({ id: l.id, label: l.label || l.kind, kind: l.kind, clicks: clicksByLink.get(l.id) ?? 0 }))
    .sort((a, b) => b.clicks - a.clicks);

  const device = new Map(byDevice.rows.map((r) => [r.device, n(r.views)]));
  const devices: Analytics["devices"] = [
    { name: "Mobile", value: device.get("mobile") ?? 0 },
    { name: "Desktop", value: device.get("desktop") ?? 0 },
    { name: "Tablet", value: device.get("tablet") ?? 0 },
  ];
  if (device.get("other")) devices.push({ name: "Other", value: device.get("other")! });

  const perHour = Array.from({ length: 24 }, () => 0);
  for (const r of byHour.rows) perHour[n(r.hour)] = n(r.views);
  const peak = Math.max(...perHour);
  const hours = perHour.map((v) => (peak ? Math.round((v / peak) * 100) : 0));

  const totals = {
    views: sum(current, views),
    visitors: sum(current, (d) => d.visitors),
    scans: sum(current, (d) => d.qr),
    taps: sum(current, (d) => d.nfc),
    clicks: sum(current, (d) => d.clicks),
    ctr: 0,
  };
  totals.ctr = totals.views ? Math.round((totals.clicks / totals.views) * 1000) / 10 : 0;

  const result: Analytics = {
    series: current.map((d) => ({ label: label(d.day), views: views(d), clicks: d.clicks })),
    totals,
    change: {
      views: percentChange(totals.views, sum(previous, views)),
      clicks: percentChange(totals.clicks, sum(previous, (d) => d.clicks)),
      scans: percentChange(totals.scans, sum(previous, (d) => d.qr)),
      taps: percentChange(totals.taps, sum(previous, (d) => d.nfc)),
    },
    links,
    sources: [
      { name: "QR scan", value: totals.scans },
      { name: "NFC tap", value: totals.taps },
      { name: "Shared link", value: sum(current, (d) => d.link) },
    ],
    devices,
    hours,
  };
  if (page?.kind === "vehicle") {
    const byIndex = new Map(byAlert.rows.map((r) => [n(r.message_index), n(r.alerts)]));
    result.alerts = (page.messages ?? []).map((message, i) => ({ message, count: byIndex.get(i) ?? 0 }));
  }
  return result;
}
