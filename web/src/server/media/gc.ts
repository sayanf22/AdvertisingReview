import { inArray, sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { media } from "../db/schema";
import { log } from "../log";
import { MEDIA_NAME, mediaStorage, type StoredFile } from "./storage";
import { removeMedia } from "./store";

/**
 * Daily media clean-up (worker job media.gc, D18, sec doc 6b-1 "deleting a page or dish deletes its file
 * in a background job"). Works the same on both media stores (MEDIA_DIR on disk or the R2 bucket):
 *
 * - an upload that neither the draft nor the published page of its user uses, and that is older than
 *   24 hours, loses its row and its files, the small dish copy included (the grace period covers an editor
 *   that uploaded but hasn't saved yet);
 * - files without a row (a crash between writing the file and recording it) and leftover temporary
 *   files (disk only) are deleted after the same 24 hours.
 */

const GRACE_HOURS = 24;

export async function collectMedia(now = Date.now()): Promise<{ rows: number; files: number }> {
  const grace = `${GRACE_HOURS} hours`;
  const removed = await withSystem(async (tx) => {
    const res = await tx.execute<{ id: string }>(sql`
      delete from media m
      where m.created_at < now() - ${grace}::interval
        and not exists (
          select 1 from profiles p
          where p.user_id = m.user_id
            and strpos(coalesce(p.draft::text, '') || ' ' || coalesce(p.published::text, ''), '/media/' || m.id::text || '.webp') > 0
        )
      returning m.id`);
    return res.rows.map((r) => r.id);
  });

  const storage = mediaStorage();
  let files = 0;
  for (const id of removed) {
    await removeMedia(storage, id).then(
      () => files++,
      (error: unknown) => log.warn("media file delete failed", { error }),
    );
  }

  // Files the database doesn't know (and stale temporary files).
  const entries: StoredFile[] = [];
  for await (const entry of storage.list()) entries.push(entry);
  const idOf = (entry: StoredFile) => (entry.temp ? undefined : MEDIA_NAME.exec(entry.name)?.[1]);
  const ids = entries.map(idOf).filter((id): id is string => !!id);
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const rows = await withSystem((tx) => tx.select({ id: media.id }).from(media).where(inArray(media.id, chunk)));
    for (const r of rows) known.add(r.id);
  }
  for (const entry of entries) {
    const id = idOf(entry);
    const orphan = entry.temp || (!!id && !known.has(id));
    if (!orphan || now - entry.modifiedMs < GRACE_HOURS * 3600_000) continue;
    await storage.remove(entry.name).then(
      () => files++,
      () => {},
    );
  }
  return { rows: removed.length, files };
}
