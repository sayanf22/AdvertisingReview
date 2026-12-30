import path from "node:path";
import { config } from "../src/server/config";
import { copyMedia } from "../src/server/media/copy";
import { diskStorage, r2Storage, r2Options } from "../src/server/media/storage";

/**
 * Copies uploaded images between MEDIA_DIR and the R2 media bucket (deploy/RUNBOOK.md step 19):
 *
 *   npm run media:to-r2 -- [--dry-run] [--back]
 *
 * Default direction is local disk -> R2; `--back` copies R2 -> local disk (rollback). `--dry-run` only
 * counts. Safe to re-run: files already there with the same bytes are skipped. Needs the four R2_
 * variables, whatever MEDIA_STORAGE says. Prints counts and file names only, never a config value.
 * Exit 0 when every file is there, 1 when a file failed, 2 for a usage or setup problem.
 */

const USAGE = "usage: media-to-r2 [--dry-run] [--back]";

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== "--dry-run" && a !== "--back")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const dryRun = args.includes("--dry-run");
  const back = args.includes("--back");

  const c = config();
  const opts = r2Options(c);
  if (!opts) {
    process.stderr.write("Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET first (deploy/RUNBOOK.md step 19).\n");
    return 2;
  }
  const disk = diskStorage(path.resolve(c.MEDIA_DIR));
  const r2 = r2Storage(opts);
  const [from, to] = back ? [r2, disk] : [disk, r2];
  const direction = back ? "R2 -> local disk" : "local disk -> R2";

  const result = await copyMedia(from, to, { dryRun });
  for (const f of result.failures) process.stdout.write(`failed: ${f.name} (${f.error})\n`);
  process.stdout.write(
    `media-to-r2: ${direction}, ${result.total} files, copied ${result.copied}, already there ${result.present}, ` +
      `vanished ${result.vanished}, failed ${result.failed}${dryRun ? " (dry run, nothing written)" : ""}\n`,
  );
  return result.failed > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    process.stderr.write(`media-to-r2 failed: ${error instanceof Error ? error.message : "unknown error"}\n`);
    process.exit(1);
  });
