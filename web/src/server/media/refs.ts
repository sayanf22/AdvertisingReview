import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../db/context";
import { media } from "../db/schema";

/**
 * Media ownership (D17): a page may only use images its own user uploaded. Checked on every draft save
 * and again on publish, with the user's id from the session (RLS limits the rows to that user too).
 */

/** The ids in `ids` that are not this user's uploads (unknown, deleted or someone else's). */
export async function foreignMedia(tx: Tx, userId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ id: media.id })
    .from(media)
    .where(and(eq(media.userId, userId), inArray(media.id, ids)));
  const own = new Set(rows.map((r) => r.id));
  return ids.filter((id) => !own.has(id));
}

export const FOREIGN_MEDIA = "An image on this page can't be used. Upload it again.";
