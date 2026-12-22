import { sql } from "drizzle-orm";
import type { LinkKind } from "@/lib/types";
import { withSystem } from "../db/context";
import { LIMITS } from "../limits";
import { dailySalt, deviceClass, visitorHash } from "../scan/visitor";
import type { LivePage } from "./live-page";

/**
 * Writes for shared-link views and button clicks (plan section 10), with the same rules as scans
 * (src/server/scan/handle.ts): visitor = HMAC(daily salt, ip + user agent), no raw IPs, and the same
 * visitor counts once per 30 seconds (double taps, re-renders). Run in the system context: these
 * requests have no session, and RLS only lets owner/system write other users' rows.
 */

const debounce = () => `${LIMITS.scan.debounceSeconds} seconds`;

export async function visitorOf(ip: string, userAgent: string) {
  return { hash: visitorHash(await dailySalt(), ip, userAgent), device: deviceClass(userAgent) };
}

/** A page view that did not come through /q or /t ("Shared link"). */
export async function countLinkView(page: LivePage, ip: string, userAgent: string) {
  const v = await visitorOf(ip, userAgent);
  await withSystem((tx) =>
    tx.execute(sql`
      insert into scan_events (qr_id, user_id, medium, visitor_hash, device_class)
      select ${page.qrId}::uuid, ${page.userId}::uuid, 'link'::scan_medium, ${v.hash}::bytea, ${v.device}::device_class
      where not exists (
        select 1 from scan_events
        where qr_id = ${page.qrId}::uuid and medium = 'link' and visitor_hash = ${v.hash}::bytea
          and created_at > now() - ${debounce()}::interval
      )`),
  );
}

/** A button click: exact through /go (https), approximate through the beacon (tel:, mailto:). */
export async function countClick(page: LivePage, link: { id: string; kind: LinkKind }, approximate: boolean, ip: string, userAgent: string) {
  const v = await visitorOf(ip, userAgent);
  await withSystem((tx) =>
    tx.execute(sql`
      insert into link_events (profile_id, user_id, link_id, kind, visitor_hash, approximate)
      select ${page.profileId}::uuid, ${page.userId}::uuid, ${link.id}, ${link.kind}::link_kind, ${v.hash}::bytea, ${approximate}
      where not exists (
        select 1 from link_events
        where profile_id = ${page.profileId}::uuid and link_id = ${link.id} and visitor_hash = ${v.hash}::bytea
          and created_at > now() - ${debounce()}::interval
      )`),
  );
}
