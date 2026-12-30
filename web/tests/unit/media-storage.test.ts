import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { diskStorage, r2Storage, type MediaStorage } from "@/server/media/storage";
import { startS3Stub, type S3Stub } from "../support/s3-stub";
import { applyTestEnv } from "../support/test-env";

/** Media storage drivers (plan.md D1, D2): one contract for disk and R2, R2 against the S3 stub. */

const KEY_ID = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const SECRET = randomBytes(32).toString("hex");
const BUCKET = "designtotap-media";

const name = () => `${randomUUID()}.webp`;
const bytes = () => randomBytes(1024 + Math.floor(Math.random() * 1024));
const BAD_NAMES = ["../a.webp", "x.png", `${randomUUID().toUpperCase()}.webp`, `${randomUUID()}.webp/../x`];

let stub: S3Stub;
let dir: string;

beforeAll(async () => {
  stub = await startS3Stub({ accessKeyId: KEY_ID, secretAccessKey: SECRET, bucket: BUCKET });
  dir = mkdtempSync(path.join(os.tmpdir(), "dtt-media-"));
});

afterAll(async () => {
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
});

const r2 = (o: { endpoint?: string; secretAccessKey?: string } = {}) =>
  r2Storage({ endpoint: o.endpoint ?? stub.url, bucket: BUCKET, accessKeyId: KEY_ID, secretAccessKey: o.secretAccessKey ?? SECRET });

const drivers: [string, () => MediaStorage][] = [
  ["disk", () => diskStorage(dir)],
  ["r2", () => r2()],
];

async function all(storage: MediaStorage) {
  const out = [];
  for await (const entry of storage.list()) out.push(entry);
  return out;
}

describe.each(drivers)("%s storage", (_label, make) => {
  it("stores, reads back the same bytes and deletes", async () => {
    const storage = make();
    const file = name();
    const data = bytes();
    await storage.put(file, data);
    expect((await storage.get(file))?.equals(data)).toBe(true);
    await storage.remove(file);
    expect(await storage.get(file)).toBeNull();
  });

  it("a missing file reads as null and deleting it is fine", async () => {
    const storage = make();
    expect(await storage.get(name())).toBeNull();
    await expect(storage.remove(name())).resolves.toBeUndefined();
  });

  it("lists every stored name with its modification time", async () => {
    const storage = make();
    const files = [name(), name(), name()];
    for (const file of files) await storage.put(file, bytes());
    const listed = await all(storage);
    for (const file of files) {
      const entry = listed.find((e) => e.name === file);
      expect(entry).toMatchObject({ name: file, temp: false });
      expect(Math.abs(Date.now() - entry!.modifiedMs)).toBeLessThan(60_000);
    }
  });

  it("refuses bad names before any I/O", async () => {
    const storage = make();
    const before = stub.requests();
    for (const bad of BAD_NAMES) {
      await expect(storage.put(bad, bytes())).rejects.toThrow("media: bad name");
      await expect(storage.get(bad)).rejects.toThrow("media: bad name");
      await expect(storage.remove(bad)).rejects.toThrow("media: bad name");
    }
    expect(stub.requests()).toBe(before);
    expect(existsSync(path.join(dir, "..", "a.webp"))).toBe(false);
  });
});

describe("disk storage", () => {
  it("lists a leftover temporary file as temp", async () => {
    const temp = `${randomUUID()}.webp.tmp-abc123`;
    writeFileSync(path.join(dir, temp), "x");
    const entry = (await all(diskStorage(dir))).find((e) => e.name === temp);
    expect(entry).toMatchObject({ name: temp, temp: true });
    await diskStorage(dir).remove(temp);
    expect(existsSync(path.join(dir, temp))).toBe(false);
  });

  it("a folder that doesn't exist yet lists nothing", async () => {
    expect(await all(diskStorage(path.join(dir, "missing")))).toEqual([]);
  });
});

describe("r2 storage", () => {
  it("follows ListObjectsV2 pages", async () => {
    const paged = await startS3Stub({ accessKeyId: KEY_ID, secretAccessKey: SECRET, bucket: BUCKET, pageSize: 2 });
    try {
      const storage = r2({ endpoint: paged.url });
      const files = [name(), name(), name(), name(), name()];
      for (const file of files) await storage.put(file, bytes());
      const listed = await all(storage);
      expect(listed.map((e) => e.name).sort()).toEqual([...files].sort());
      expect(paged.requests()).toBe(5 + 3);
    } finally {
      await paged.close();
    }
  });

  it("sends the image type and a signed body hash", async () => {
    const file = name();
    await r2().put(file, bytes());
    expect(stub.objects.get(file)?.contentType).toBe("image/webp");
  });

  it("a wrong secret fails with only the operation and the status", async () => {
    const wrong = randomBytes(32).toString("hex");
    const error = (await r2({ secretAccessKey: wrong }).put(name(), bytes()).catch((e: unknown) => e)) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/put failed \(HTTP 403\)/);
    for (const secret of [wrong, SECRET, KEY_ID]) {
      expect(error.message).not.toContain(secret);
      expect(String(error.stack)).not.toContain(secret);
    }
  });

  it("an unreachable endpoint fails without the secret in the message", async () => {
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", () => resolve()));
    const { port } = closed.address() as { port: number };
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const error = (await r2({ endpoint: `http://127.0.0.1:${port}` }).get(name()).catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/^media storage: get failed \(/);
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(KEY_ID);
    expect(error.message).not.toContain(String(port));
  });
});

describe("GET /media/{uuid}.webp with MEDIA_STORAGE=r2", () => {
  it("serves an object from the bucket with the usual headers, and 404 no-store for a missing one", async () => {
    const saved = { ...process.env };
    try {
      applyTestEnv({
        MEDIA_STORAGE: "r2",
        R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
        R2_ACCESS_KEY_ID: KEY_ID,
        R2_SECRET_ACCESS_KEY: SECRET,
        R2_BUCKET: BUCKET,
        R2_ENDPOINT: stub.url,
      });
      vi.resetModules();
      const { GET } = await import("@/app/media/[file]/route");
      const id = randomUUID();
      const data = bytes();
      await r2().put(`${id}.webp`, data);

      const call = (file: string) => GET(new Request("http://localhost/media/x"), { params: Promise.resolve({ file }) });
      const res = await call(`${id}.webp`);
      expect(res.status).toBe(200);
      expect(Buffer.from(await res.arrayBuffer()).equals(data)).toBe(true);
      expect(res.headers.get("content-type")).toBe("image/webp");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("cache-control")).toContain("immutable");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");

      // The 320 px dish copy comes from the bucket too; without one, the full image answers.
      const small = bytes();
      const dish = randomUUID();
      await r2().put(`${dish}-320.webp`, small);
      const smallRes = await call(`${dish}-320.webp`);
      expect(smallRes.status).toBe(200);
      expect(Buffer.from(await smallRes.arrayBuffer()).equals(small)).toBe(true);
      const fallback = await call(`${id}-320.webp`);
      expect(fallback.status).toBe(200);
      expect(Buffer.from(await fallback.arrayBuffer()).equals(data)).toBe(true);
      expect(fallback.headers.get("cache-control")).toContain("immutable");

      const gone = await call(`${randomUUID()}.webp`);
      expect(gone.status).toBe(404);
      expect(gone.headers.get("cache-control")).toBe("no-store");
    } finally {
      for (const key of Object.keys(process.env)) delete process.env[key];
      Object.assign(process.env, saved);
      vi.resetModules();
    }
  });
});
