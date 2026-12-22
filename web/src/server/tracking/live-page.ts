import { and, eq, isNotNull } from "drizzle-orm";
import type { Profile } from "@/lib/types";
import { withSystem } from "../db/context";
import { profiles, qrCodes, users } from "../db/schema";

/**
 * The live page behind a public beacon, link or alert (plan section 10, D20, D28): published, the
 * account approved and the card active. Anything else is "no page" and nothing is counted. Read in the
 * system context because these requests have no session; only the published version is returned.
 */

export type LivePage = { profileId: string; qrId: string; userId: string; slug: string; profile: Profile };

export const SLUG = /^[a-z0-9-]{1,60}$/;

export async function livePage(slug: string): Promise<LivePage | null> {
  if (!SLUG.test(slug)) return null;
  const [row] = await withSystem((tx) =>
    tx
      .select({ profileId: profiles.id, qrId: profiles.qrId, userId: profiles.userId, slug: profiles.slug, published: profiles.published })
      .from(profiles)
      .innerJoin(users, eq(users.id, profiles.userId))
      .innerJoin(qrCodes, eq(qrCodes.id, profiles.qrId))
      .where(and(eq(profiles.slug, slug), isNotNull(profiles.published), eq(users.status, "approved"), eq(qrCodes.status, "active"))),
  );
  if (!row?.published) return null;
  return { profileId: row.profileId, qrId: row.qrId, userId: row.userId, slug: row.slug, profile: row.published };
}
