import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { shopDay } from "../analytics/time";
import { hmacWithKey } from "../crypto";
import { withSystem } from "../db/context";
import { dailySalts } from "../db/schema";

/**
 * Visitor identity for counting (plan section 10): `visitor_hash = HMAC(daily_salt, ip + user_agent)`.
 * The salt is 32 random bytes per shop day (the analytics day, src/server/analytics/time.ts), so hashes
 * from different days can't be linked, and raw IPs are never stored. Salts older than 2 days are
 * deleted by the worker (salts.rotate).
 */

let cached: { day: string; salt: Buffer } | undefined;

/** Today's salt (created by the first request of the day; every process reads the same row). */
export async function dailySalt(now = new Date()): Promise<Buffer> {
  const day = shopDay(now);
  if (cached?.day === day) return cached.salt;
  const salt = await withSystem(async (tx) => {
    await tx.insert(dailySalts).values({ day, salt: randomBytes(32) }).onConflictDoNothing();
    const [row] = await tx.select({ salt: dailySalts.salt }).from(dailySalts).where(eq(dailySalts.day, day));
    return row!.salt;
  });
  cached = { day, salt };
  return salt;
}

export function visitorHash(salt: Buffer, ip: string, userAgent: string): Buffer {
  return hmacWithKey(salt, `${ip}\n${userAgent}`);
}

export type DeviceClass = "mobile" | "tablet" | "desktop" | "other";

export function deviceClass(userAgent: string | null | undefined): DeviceClass {
  const ua = userAgent ?? "";
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return "tablet";
  if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(ua)) return "mobile";
  if (/Windows NT|Macintosh|X11|CrOS|Linux x86_64/i.test(ua)) return "desktop";
  return "other";
}
