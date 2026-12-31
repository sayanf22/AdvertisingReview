import type { MediaStorage } from "./storage";

/**
 * Copies every image from one media store to another (RUNBOOK step 20: local disk to R2, or back for a
 * rollback). A file already there with the same bytes is left alone, so a run can be repeated. Every
 * written file is read back and compared. One failing file is counted and reported; it never stops the
 * run. Error messages come from the storage drivers, which never put URLs, keys or bodies in them.
 */

export type CopyResult = {
  total: number;
  copied: number;
  present: number;
  vanished: number;
  failed: number;
  failures: { name: string; error: string }[];
};

export async function copyMedia(
  from: MediaStorage,
  to: MediaStorage,
  opts: { dryRun?: boolean; concurrency?: number } = {},
): Promise<CopyResult> {
  const result: CopyResult = { total: 0, copied: 0, present: 0, vanished: 0, failed: 0, failures: [] };
  const names: string[] = [];
  for await (const entry of from.list()) if (!entry.temp) names.push(entry.name);
  result.total = names.length;

  const copyOne = async (name: string) => {
    try {
      const src = await from.get(name);
      if (!src) {
        result.vanished++;
        return;
      }
      const dst = await to.get(name);
      if (dst?.equals(src)) {
        result.present++;
        return;
      }
      if (opts.dryRun) {
        result.copied++;
        return;
      }
      await to.put(name, src);
      if ((await to.get(name))?.equals(src)) {
        result.copied++;
      } else {
        result.failed++;
        result.failures.push({ name, error: "read back differs" });
      }
    } catch (error) {
      result.failed++;
      result.failures.push({ name, error: error instanceof Error ? error.message : "unknown" });
    }
  };

  let next = 0;
  const worker = async () => {
    while (next < names.length) await copyOne(names[next++]!);
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
  return result;
}
