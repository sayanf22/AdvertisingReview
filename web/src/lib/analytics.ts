import type { LinkKind, Profile } from "./types";

/**
 * DEMO analytics, generated deterministically per account.
 * Backend: GET /api/me/analytics?days=7|30|90 returning this same shape,
 * aggregated from the events table (see docs/security-and-backend-flow.md).
 */
export type RangeDays = 7 | 30 | 90;

export type Analytics = {
  series: { label: string; views: number; clicks: number }[];
  totals: { views: number; visitors: number; scans: number; taps: number; clicks: number; ctr: number };
  change: { views: number; clicks: number; scans: number; taps: number };
  links: { id: string; label: string; kind: LinkKind; clicks: number }[];
  sources: { name: string; value: number }[];
  devices: { name: string; value: number }[];
  hours: number[];
  alerts?: { message: string; count: number }[];
};

function seedOf(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function getAnalytics(email: string, profile: Profile, days: RangeDays, today = new Date()): Analytics {
  const r = rng(seedOf(`${email}:${days}`));
  const base = 18 + Math.floor(r() * 40);
  const series: Analytics["series"] = [];
  let views = 0;
  let clicks = 0;
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const weekend = d.getDay() === 0 || d.getDay() === 6 ? 1.35 : 1;
    const trend = 1 + (days - i) / (days * 2.5);
    const v = Math.round(base * weekend * trend * (0.7 + r() * 0.6));
    const c = Math.round(v * (0.28 + r() * 0.18));
    views += v;
    clicks += c;
    series.push({ label: `${d.getDate()} ${months[d.getMonth()]}`, views: v, clicks: c });
  }

  const scans = Math.round(views * 0.62);
  const taps = Math.round(views * 0.21);
  const pct = () => Math.round((r() * 40 - 8) * 10) / 10;

  const weights = profile.links.map((_, i) => (profile.links.length - i) * (0.6 + r()));
  const wSum = weights.reduce((a, b) => a + b, 0) || 1;
  const links = profile.links
    .map((l, i) => ({ id: l.id, label: l.label || l.kind, kind: l.kind, clicks: Math.round((clicks * weights[i]!) / wSum) }))
    .sort((a, b) => b.clicks - a.clicks);

  const hours = Array.from({ length: 24 }, (_, h) => {
    const peak = Math.exp(-((h - 13) ** 2) / 18) + 0.8 * Math.exp(-((h - 20) ** 2) / 8);
    return Math.round((peak + r() * 0.15) * 100);
  });

  const alerts = profile.vehicle?.messages.map((message, i) => ({
    message,
    count: Math.max(1, Math.round((clicks / (i + 2)) * (0.4 + r() * 0.3))),
  }));

  return {
    series,
    totals: {
      views,
      visitors: Math.round(views * 0.71),
      scans,
      taps,
      clicks,
      ctr: views ? Math.round((clicks / views) * 1000) / 10 : 0,
    },
    change: { views: pct(), clicks: pct(), scans: pct(), taps: pct() },
    links,
    sources: [
      { name: "QR scan", value: scans },
      { name: "NFC tap", value: taps },
      { name: "Shared link", value: Math.max(0, views - scans - taps) },
    ],
    devices: [
      { name: "Mobile", value: Math.round(views * 0.86) },
      { name: "Desktop", value: Math.round(views * 0.1) },
      { name: "Tablet", value: Math.round(views * 0.04) },
    ],
    hours,
    alerts,
  };
}
