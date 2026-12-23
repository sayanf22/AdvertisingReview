import { api } from "./api";
import type { LinkKind } from "./types";

/**
 * The signed-in user's analytics: GET /api/me/analytics?days=7|30|90, counted and aggregated on the
 * server (src/server/analytics/report.ts). Only the user's own rows are ever read (session + RLS).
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

export function fetchAnalytics(days: RangeDays, signal?: AbortSignal): Promise<Analytics> {
  return api<Analytics>(`/api/me/analytics?days=${days}`, { signal });
}
