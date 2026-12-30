import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { copyMedia } from "@/server/media/copy";
import { diskStorage, r2Storage } from "@/server/media/storage";
import { startS3Stub, type S3Stub } from "../support/s3-stub";
import { testEnv } from "../support/test-env";

/** Copy tool between local disk and R2 (RUNBOOK step 19), against the S3 stub. */

const KEY_ID = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const SECRET = randomBytes(32).toString("hex");
const BUCKET = "designtotap-media";
const WEB = path.join(import.meta.dirname, "..", "..");

const dirs: string[] = [];
const stubs: S3Stub[] = [];
const tmp = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dtt-copy-"));
  dirs.push(dir);
  return dir;
};
const stub = async () => {
  const s = await startS3Stub({ accessKeyId: KEY_ID, secretAccessKey: SECRET, bucket: BUCKET });
  stubs.push(s);
  return s;
};
const r2 = (s: S3Stub, secretAccessKey = SECRET) => r2Storage({ endpoint: s.url, bucket: BUCKET, accessKeyId: KEY_ID, secretAccessKey });

let source: string;
let files: Map<string, Buffer>;

beforeAll(() => {
  source = tmp();
  // A dish photo with its 320 px copy, and one other upload: the small copy is a file of its own.
  const dish = randomUUID();
  files = new Map([`${dish}.webp`, `${dish}-320.webp`, `${randomUUID()}.webp`].map((name) => [name, randomBytes(2048)] as const));
  for (const [name, data] of files) writeFileSync(path.join(source, name), data);
  writeFileSync(path.join(source, `${randomUUID()}.webp.tmp-abc123`), "partial");
});

afterEach(async () => {
  for (const s of stubs.splice(0)) await s.close();
});

afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("copyMedia", () => {
  it("copies every image once, skips temp files, and a re-run finds them all there", async () => {
    const s = await stub();
    const first = await copyMedia(diskStorage(source), r2(s));
    expect(first).toEqual({ total: 3, copied: 3, present: 0, vanished: 0, failed: 0, failures: [] });
    expect([...s.objects.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [name, data] of files) expect(s.objects.get(name)!.data.equals(data)).toBe(true);

    const again = await copyMedia(diskStorage(source), r2(s));
    expect(again).toMatchObject({ total: 3, copied: 0, present: 3, failed: 0 });

    const [changed] = files.keys();
    s.objects.get(changed!)!.data = randomBytes(10);
    const fixed = await copyMedia(diskStorage(source), r2(s));
    expect(fixed).toMatchObject({ total: 3, copied: 1, present: 2, failed: 0 });
    expect(s.objects.get(changed!)!.data.equals(files.get(changed!)!)).toBe(true);
  });

  it("a dry run reports what it would copy and writes nothing", async () => {
    const s = await stub();
    const result = await copyMedia(diskStorage(source), r2(s), { dryRun: true });
    expect(result).toMatchObject({ total: 3, copied: 3, present: 0, failed: 0 });
    expect(s.objects.size).toBe(0);
  });

  it("copies back from R2 to an empty folder (rollback)", async () => {
    const s = await stub();
    await copyMedia(diskStorage(source), r2(s));
    const back = tmp();
    const result = await copyMedia(r2(s), diskStorage(back));
    expect(result).toMatchObject({ total: 3, copied: 3, failed: 0 });
    for (const [name, data] of files) expect((await diskStorage(back).get(name))?.equals(data)).toBe(true);
  });

  it("counts a failing destination per file, without the secret, and still resolves", async () => {
    const s = await stub();
    const wrong = randomBytes(32).toString("hex");
    const result = await copyMedia(diskStorage(source), r2(s, wrong));
    expect(result).toMatchObject({ total: 3, copied: 0, failed: 3 });
    expect(result.failures).toHaveLength(3);
    for (const f of result.failures) {
      expect(f.error).toContain("HTTP 403");
      expect(f.error).not.toContain(wrong);
      expect(f.error).not.toContain(KEY_ID);
    }
    expect(s.objects.size).toBe(0);
  });
});

describe("scripts/media-to-r2.ts", () => {
  const R2_VARS = ["MEDIA_STORAGE", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_ENDPOINT"];

  // Async spawn: the S3 stub runs in this process, so the event loop must stay free (spawnSync would deadlock).
  const run = (args: string[], overrides: Record<string, string | undefined>) => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of R2_VARS) delete env[key];
    Object.assign(env, testEnv({ MEDIA_DIR: source, ...overrides }));
    const child = spawn(process.execPath, ["--import", "tsx", "scripts/media-to-r2.ts", ...args], { cwd: WEB, env, timeout: 60_000 });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    return new Promise<{ status: number | null; out: string; stdout: string }>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (status) => resolve({ status, out: stdout + stderr, stdout }));
    });
  };

  it("counts the files in a dry run and exits 0", async () => {
    const s = await stub();
    const res = await run(["--dry-run"], {
      R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      R2_ACCESS_KEY_ID: KEY_ID,
      R2_SECRET_ACCESS_KEY: SECRET,
      R2_BUCKET: BUCKET,
      R2_ENDPOINT: s.url,
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/3 files/);
    expect(res.stdout).toContain("dry run");
    expect(res.out).not.toContain(SECRET);
    expect(res.out).not.toContain(KEY_ID);
    expect(s.objects.size).toBe(0);
  });

  it("exits 2 and names the variables when R2 isn't set up", async () => {
    const res = await run(["--dry-run"], {});
    expect(res.status).toBe(2);
    expect(res.out).toContain("R2_ACCOUNT_ID");
  });

  it("exits 2 on an unknown flag", async () => {
    const res = await run(["--force"], {});
    expect(res.status).toBe(2);
    expect(res.out).toContain("usage: media-to-r2");
  });
});
