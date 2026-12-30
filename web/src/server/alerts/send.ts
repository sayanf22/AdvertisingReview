import { hmac } from "../crypto";
import { withSystem } from "../db/context";
import { alertEvents } from "../db/schema";
import { LIMITS } from "../limits";
import { log } from "../log";
import { limiter } from "../ratelimit";
import { noteUnknownSlug, pageLookupsBlocked } from "../scan/unknown-slugs";
import { verifyTurnstile } from "../turnstile";
import { livePage } from "../tracking/live-page";
import { alertDelivery } from "./delivery";

/**
 * POST /api/alerts/{slug}: a passer-by taps one of a Gaadi Hatao page's preset alerts (sec doc 6b,
 * plan section 9, D28). Limits so a car owner can't be spammed:
 *   3 alerts per car per network per 10 minutes, then 429;
 *   Cloudflare Turnstile from the 2nd alert per car and network;
 *   30 alerts per car per day, then alerts for that car pause until the next day.
 * The alert is emailed to the owner (./delivery.ts); `delivered` says whether it was queued, so the
 * visitor can be told to call instead. Only the alert index and an HMAC of the IP are stored; nothing
 * about the sender, and the email carries only the owner's own preset text.
 */

export const TEXT = {
  tooMany: "Bahut alerts bhej diye. Thodi der baad try karo.",
  paused: "Is gaadi ke alerts aaj ke liye band hain.",
} as const;

const perCarAndIp = () => limiter("alert_qr_ip", LIMITS.gaadiHatao.perQrAndIp);
const perCarDay = () => limiter("alert_qr_day", LIMITS.gaadiHatao.perQrDay);

export type AlertResult =
  | { kind: "ok"; delivered: boolean }
  | { kind: "not_found" }
  | { kind: "bad_message" }
  | { kind: "turnstile" }
  | { kind: "limited"; retryAfter: number; error: string };

/** `pageMarker`: the request's page marker cookie (a card scan or the page's robot check set it). */
export async function sendAlert(
  slug: string,
  input: { message: number; turnstileToken?: string },
  ip: string,
  pageMarker?: string | null,
): Promise<AlertResult> {
  // Unknown addresses count toward the network's limit, so the 404/400 answers can't be used to find cars.
  if (await pageLookupsBlocked(ip, slug, pageMarker)) return { kind: "not_found" };
  const page = await livePage(slug);
  if (!page || page.profile.kind !== "vehicle") {
    await noteUnknownSlug(ip);
    return { kind: "not_found" };
  }
  const message = page.profile.vehicle?.messages[input.message];
  if (!message?.trim()) return { kind: "bad_message" };

  // The per-network count is taken first, so parallel requests can't all pass it, and the car's daily
  // budget is only taken by an alert that passed it (and Turnstile). An alert refused after the
  // per-network count gives that point back.
  const key = `${page.qrId}:${ip}`;
  const mine = await perCarAndIp().consume(key);
  if (!mine.allowed) return { kind: "limited", retryAfter: mine.retryAfter, error: TEXT.tooMany };
  if (mine.consumed - 1 >= 1 && !(await verifyTurnstile(input.turnstileToken, { ip, action: "vehicle_alert" }))) {
    await perCarAndIp().reward(key);
    return { kind: "turnstile" };
  }
  const day = await perCarDay().consume(page.qrId);
  if (!day.allowed) {
    await perCarAndIp().reward(key);
    return { kind: "limited", retryAfter: day.retryAfter, error: TEXT.paused };
  }

  const delivery = alertDelivery();
  let delivered = false;
  try {
    delivered = await delivery.deliver({ profileId: page.profileId, userId: page.userId, qrId: page.qrId, message, plate: page.profile.vehicle?.plate ?? "" });
  } catch (error) {
    log.error("alert delivery failed", { channel: delivery.name, error });
  }
  await withSystem((tx) =>
    tx.insert(alertEvents).values({
      profileId: page.profileId,
      qrId: page.qrId,
      userId: page.userId,
      messageIndex: input.message,
      ipHash: hmac("ip", ip),
      delivered,
    }),
  );
  return { kind: "ok", delivered };
}
