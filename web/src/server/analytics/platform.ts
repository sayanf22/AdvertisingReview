import { sql } from "drizzle-orm";
import { withOwner, type Tx } from "../db/context";
import { dayLabel, localDay, startOf } from "./report";
import { addDays, shopDay } from "./time";

/**
 * The owner's numbers for the whole platform (GET /api/owner/analytics, Overview "Traffic"), from the
 * raw events (kept 90 days), so only counted things are shown (plan section 10):
 *
 * - views = QR scans + NFC taps + shared-link views (scan_events);
 * - visitors = unique visitors per shop day, added up over the days (visitor hashes change every day,
 *   so a longer unique count doesn't exist);
 * - clicks = every button click (link_events); `approxClicks` = the phone and email ones, counted by the
 *   page beacon and therefore approximate.
 */

export type PlatformDays = 7 | 30;
export type PlatformAnalytics = {
  series: { label: string; views: number; clicks: number }[];
  totals: { views: number; qrScans: number; nfcTaps: number; linkViews: number; visitors: number; clicks: number; approxClicks: number };
  top: { userId: string; name: string; slug: string | null; views: number; visitors: number }[];
};

const TOP = 5;
const n = (v: unknown) => Number(v ?? 0);

export function platformAnalytics(days: PlatformDays, now = new Date()): Promise<PlatformAnalytics> {
  const today = shopDay(now);
  const start = addDays(today, -(days - 1));
  const from = startOf(start);
  const end = startOf(addDays(today, 1));

  return withOwner(async (tx) => {
    const [perDay, top] = await Promise.all([
      tx.execute<{ day: string; qr: number; nfc: number; link: number; visitors: number; clicks: number; approx: number }>(sql`
        with days as (
          select d::date as day from generate_series(${start}::date, ${today}::date, interval '1 day') d
        ),
        s as (
          select ${localDay("created_at")} as day,
                 count(*) filter (where medium = 'qr') as qr,
                 count(*) filter (where medium = 'nfc') as nfc,
                 count(*) filter (where medium = 'link') as link,
                 count(distinct visitor_hash) as visitors
          from scan_events
          where created_at >= ${from} and created_at < ${end}
          group by 1
        ),
        c as (
          select ${localDay("created_at")} as day, count(*) as clicks, count(*) filter (where approximate) as approx
          from link_events
          where created_at >= ${from} and created_at < ${end}
          group by 1
        )
        select to_char(days.day, 'YYYY-MM-DD') as day,
               coalesce(s.qr, 0) as qr, coalesce(s.nfc, 0) as nfc, coalesce(s.link, 0) as link,
               coalesce(s.visitors, 0) as visitors, coalesce(c.clicks, 0) as clicks, coalesce(c.approx, 0) as approx
        from days
        left join s on s.day = days.day
        left join c on c.day = days.day
        order by days.day`),
      tx.execute<{ user_id: string; views: number; visitors: number; slug: string | null; page_name: string | null; business_name: string | null; name: string }>(sql`
        with per as (
          select user_id, ${localDay("created_at")} as day, count(*) as views, count(distinct visitor_hash) as visitors
          from scan_events
          where created_at >= ${from} and created_at < ${end}
          group by 1, 2
        ),
        totals as (
          select user_id, sum(views) as views, sum(visitors) as visitors from per group by 1
        )
        select t.user_id, t.views, t.visitors, p.slug, p.published->>'name' as page_name, u.business_name, u.name
        from totals t
        join users u on u.id = t.user_id and u.role = 'user'
        left join profiles p on p.user_id = t.user_id
        order by t.views desc, t.visitors desc, u.name
        limit ${TOP}`),
    ]);
    const rows = perDay.rows.map((r) => ({ day: r.day, qr: n(r.qr), nfc: n(r.nfc), link: n(r.link), visitors: n(r.visitors), clicks: n(r.clicks), approx: n(r.approx) }));
    const sum = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((acc, r) => acc + pick(r), 0);
    const qrScans = sum((r) => r.qr);
    const nfcTaps = sum((r) => r.nfc);
    const linkViews = sum((r) => r.link);
    return {
      series: rows.map((r) => ({ label: dayLabel(r.day), views: r.qr + r.nfc + r.link, clicks: r.clicks })),
      totals: { views: qrScans + nfcTaps + linkViews, qrScans, nfcTaps, linkViews, visitors: sum((r) => r.visitors), clicks: sum((r) => r.clicks), approxClicks: sum((r) => r.approx) },
      top: top.rows.map((r) => ({
        userId: r.user_id,
        name: r.page_name?.trim() || r.business_name?.trim() || r.name,
        slug: r.slug,
        views: n(r.views),
        visitors: n(r.visitors),
      })),
    };
  });
}

/**
 * Views (QR + NFC + shared link) and visitors (once per day, added up) of each account over the last
 * `days` shop days, from the raw events. Accounts without events are missing from the map.
 */
export async function trafficByUser(tx: Tx, userIds: string[], days: number, now = new Date()) {
  const out = new Map<string, { views: number; visitors: number }>();
  if (userIds.length === 0) return out;
  const today = shopDay(now);
  const res = await tx.execute<{ user_id: string; views: number; visitors: number }>(sql`
    with per as (
      select user_id, ${localDay("created_at")} as day, count(*) as views, count(distinct visitor_hash) as visitors
      from scan_events
      where user_id in (${sql.join(
        userIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
        and created_at >= ${startOf(addDays(today, -(days - 1)))} and created_at < ${startOf(addDays(today, 1))}
      group by 1, 2
    )
    select user_id, sum(views) as views, sum(visitors) as visitors from per group by 1`);
  for (const r of res.rows) out.set(r.user_id, { views: n(r.views), visitors: n(r.visitors) });
  return out;
}
