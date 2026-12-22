/**
 * Analytics days are shop days (India Standard Time, no daylight saving), so "today" on a shopkeeper's
 * dashboard starts at local midnight. The visitor-hash salt changes on the same boundary
 * (src/server/scan/visitor.ts), so "unique visitors per day" counts each visitor once per shown day.
 */

export const ANALYTICS_TIME_ZONE = "Asia/Kolkata";

const dayFormat = new Intl.DateTimeFormat("en-CA", { timeZone: ANALYTICS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

/** YYYY-MM-DD of the shop day that contains `at`. */
export function shopDay(at: Date = new Date()): string {
  return dayFormat.format(at);
}

/** YYYY-MM-DD `n` days after `day` (negative = before). */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
