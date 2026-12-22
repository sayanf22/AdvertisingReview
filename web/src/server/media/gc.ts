import { readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { inArray, sql } from "drizzle-orm";
import { withSystem } from "../db/context";
import { media } from "../db/schema";
import { log } from "../log";
import { MEDIA_ID, mediaDir, mediaFile } from "./store";

/**
 * Daily media clean-up (worker job media.gc, D18, sec doc 6b-1 "deleting a page or dish deletes its file
 * in a background job"):
 *
 * - an upload that neither the draft nor the published page of its user uses, and that is older than
 *   24 hours, loses its row and its file (the grace period covers an editor that uploaded but hasn't
 *   saved yet);
 * - files without a row (a crash between writing the file and recording it) and leftover temporary
 *   files are deleted after the same 24 hours.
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

  let files = 0;
  for (const id of removed) {
    await unlink(mediaFile(id)).then(
      () => files++,
      (error: NodeJS.ErrnoException) => error.code === "ENOENT" || log.warn("media file delete failed", { error }),
    );
  }

  // Files the database doesn't know (and stale temporary files).
  const dir = mediaDir();
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [] as string[];
  });
  const ids = names.map((n) => /^([0-9a-f-]{36})\.webp$/.exec(n)?.[1]).filter((id): id is string => !!id && MEDIA_ID.test(id));
  const known = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const chunk = ids.slice(i, i + 1000);
    const rows = await withSystem((tx) => tx.select({ id: media.id }).from(media).where(inArray(media.id, chunk)));
    for (const r of rows) known.add(r.id);
  }
  for (const name of names) {
    const id = /^([0-9a-f-]{36})\.webp$/.exec(name)?.[1];
    const orphan = id ? MEDIA_ID.test(id) && !known.has(id) : /\.webp\.tmp-[0-9a-f]+$/.test(name);
    if (!orphan) continue;
    const file = path.join(dir, name);
    const info = await stat(file).catch(() => null);
    if (!info || now - info.mtimeMs < GRACE_HOURS * 3600_000) continue;
    await unlink(file).then(
      () => files++,
      () => {},
    );
  }
  return { rows: removed.length, files };
}
