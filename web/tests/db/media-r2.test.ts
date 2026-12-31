import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { GET } from "@/app/media/[file]/route";
import { closeDb } from "@/server/db";
import { withSystem } from "@/server/db/context";
import { media } from "@/server/db/schema";
import { collectMedia } from "@/server/media/gc";
import { diskStorage, mediaStorage, otherMediaStorage, r2Storage } from "@/server/media/storage";
import { removeMediaEverywhere } from "@/server/media/store";
import { startS3Stub, type S3Stub } from "../support/s3-stub";
import { applyTestEnv } from "../support/test-env";
import { makeUser } from "./rows";
/**
 * Media with MEDIA_STORAGE=r2 against the S3 stub and this run's database (plan.md D1, review of the
 * uploads-bandwidth task): GET /media reads only ids with a row and keeps served images in memory;
 * clean-up and erasure delete from the bucket and from the old MEDIA_DIR copy.
 */
const KEY_ID = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const SECRET = randomBytes(32).toString("hex");
const BUCKET = "designtotap-media";
const DAY = 864e5;
let stub: S3Stub;
let dir: string;
let userId: string;
const bytes = () => randomBytes(1024 + Math.floor(Math.random() * 1024));
const bucket = (secretAccessKey = SECRET) => r2Storage({ endpoint: stub.url, bucket: BUCKET, accessKeyId: KEY_ID, secretAccessKey });
const call = (file: string) => GET(new Request("http://localhost/media/x"), { params: Promise.resolve({ file }) });
const body = async (res: Response) => Buffer.from(await res.arrayBuffer());
async function addRow(kind: "logo" | "dish" | "gallery", createdAt = new Date()) {
  const [row] = await withSystem((tx) => tx.insert(media).values({ userId, kind, bytes: 10, width: 1, height: 1, createdAt }).returning({ id: media.id }));
  return row!.id;
}
const rowExists = async (id: string) => (await withSystem((tx) => tx.select({ id: media.id }).from(media).where(eq(media.id, id)))).length > 0;
beforeAll(async () => {
  stub = await startS3Stub({ accessKeyId: KEY_ID, secretAccessKey: SECRET, bucket: BUCKET });
  dir = mkdtempSync(path.join(os.tmpdir(), "dtt-media-r2-"));
  applyTestEnv({
    DATABASE_URL: inject("db").appUrl,
    MEDIA_DIR: dir,
    MEDIA_STORAGE: "r2",
    R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    R2_ACCESS_KEY_ID: KEY_ID,
    R2_SECRET_ACCESS_KEY: SECRET,
    R2_BUCKET: BUCKET,
    R2_ENDPOINT: stub.url,
  });
  userId = (await makeUser()).id;
});
afterAll(async () => {
  await stub.close();
  rmSync(dir, { recursive: true, force: true });
  await closeDb();
});
describe("GET /media/{file} with MEDIA_STORAGE=r2", () => {
  it("uses the bucket, with MEDIA_DIR as the other store", () => {
    expect(mediaStorage().driver).toBe("r2");
    expect(otherMediaStorage()?.driver).toBe("local");
  });

  it("serves an object with the usual headers, and reads nothing from the bucket for an id without a row", async () => {
    const id = await addRow("logo");
    const data = bytes();
    await bucket().put(`${id}.webp`, data);
    const res = await call(`${id}.webp`);
    expect(res.status).toBe(200);
    expect((await body(res)).equals(data)).toBe(true);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");

    const stray = randomUUID();
    await bucket().put(`${stray}.webp`, bytes());
    const before = stub.requests();
    for (const name of [`${randomUUID()}.webp`, `${randomUUID()}-320.webp`, `${stray}.webp`, `${stray}-320.webp`]) {
      const missing = await call(name);
      expect(missing.status, name).toBe(404);
      expect(missing.headers.get("cache-control")).toBe("no-store");
    }
    // A logo has no small copy: {id}-320.webp answers with the full image, already in memory.
    const small = await call(`${id}-320.webp`);
    expect(small.status).toBe(200);
    expect((await body(small)).equals(data)).toBe(true);
    expect(stub.requests()).toBe(before);
  });

  it("serves the 320 px copy of a dish photo, or the full image when there is none", async () => {
    const dish = await addRow("dish");
    const full = bytes();
    const small = bytes();
    await bucket().put(`${dish}.webp`, full);
    await bucket().put(`${dish}-320.webp`, small);
    expect((await body(await call(`${dish}-320.webp`))).equals(small)).toBe(true);
    expect((await body(await call(`${dish}.webp`))).equals(full)).toBe(true);

    const older = await addRow("dish");
    const only = bytes();
    await bucket().put(`${older}.webp`, only);
    const fallback = await call(`${older}-320.webp`);
    expect(fallback.status).toBe(200);
    expect((await body(fallback)).equals(only)).toBe(true);
  });

  it("answers a repeated request from memory, and 404 as soon as the row is deleted", async () => {
    const id = await addRow("gallery");
    const data = bytes();
    await bucket().put(`${id}.webp`, data);
    expect((await call(`${id}.webp`)).status).toBe(200);
    const before = stub.requests();
    const again = await call(`${id}.webp`);
    expect((await body(again)).equals(data)).toBe(true);
    expect(stub.requests()).toBe(before);

    await withSystem((tx) => tx.delete(media).where(eq(media.id, id)));
    expect(stub.objects.has(`${id}.webp`)).toBe(true);
    expect((await call(`${id}.webp`)).status).toBe(404);
  });
});

describe("media clean-up and erasure with MEDIA_STORAGE=r2", () => {
  it("gc deletes an unused upload from the bucket and from MEDIA_DIR, and orphans in both after 24 hours", async () => {
    const old = new Date(Date.now() - 2 * DAY);
    const unused = await addRow("dish", old);
    const recent = await addRow("logo");
    const names = (id: string) => [`${id}.webp`, `${id}-320.webp`];
    for (const name of names(unused)) {
      await bucket().put(name, bytes());
      writeFileSync(path.join(dir, name), "x");
    }
    await bucket().put(`${recent}.webp`, bytes());
    const orphanOld = `${randomUUID()}-320.webp`;
    const orphanNew = `${randomUUID()}.webp`;
    await bucket().put(orphanOld, bytes());
    await bucket().put(orphanNew, bytes());
    stub.objects.get(orphanOld)!.modified = old;
    const strayOld = path.join(dir, `${randomUUID()}.webp`);
    const strayNew = path.join(dir, `${randomUUID()}.webp`);
    writeFileSync(strayOld, "x");
    writeFileSync(strayNew, "x");
    utimesSync(strayOld, old, old);

    const result = await collectMedia();
    expect(result.rows).toBeGreaterThanOrEqual(1);
    expect(await rowExists(unused)).toBe(false);
    expect(await rowExists(recent)).toBe(true);
    for (const name of names(unused)) {
      expect(stub.objects.has(name), name).toBe(false);
      expect(existsSync(path.join(dir, name)), name).toBe(false);
    }
    expect(stub.objects.has(`${recent}.webp`)).toBe(true);
    expect(stub.objects.has(orphanOld)).toBe(false);
    expect(stub.objects.has(orphanNew)).toBe(true);
    expect(existsSync(strayOld)).toBe(false);
    expect(existsSync(strayNew)).toBe(true);
  });

  it("a failing other store never stops the clean-up of the media store", async () => {
    const local = mkdtempSync(path.join(os.tmpdir(), "dtt-media-main-"));
    try {
      const unused = await addRow("dish", new Date(Date.now() - 2 * DAY));
      const files = [`${unused}.webp`, `${unused}-320.webp`].map((name) => path.join(local, name));
      for (const file of files) writeFileSync(file, "x");
      const broken = bucket(randomBytes(32).toString("hex"));
      await expect(collectMedia(Date.now(), diskStorage(local), broken)).resolves.toMatchObject({ rows: expect.any(Number) });
      for (const file of files) expect(existsSync(file), file).toBe(false);
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });

  it("removeMediaEverywhere deletes both files from both stores, and throws when the media store fails", async () => {
    const id = randomUUID();
    const names = [`${id}.webp`, `${id}-320.webp`];
    for (const name of names) {
      await bucket().put(name, bytes());
      writeFileSync(path.join(dir, name), "x");
    }
    await removeMediaEverywhere(id);
    for (const name of names) {
      expect(stub.objects.has(name)).toBe(false);
      expect(existsSync(path.join(dir, name))).toBe(false);
    }
    await expect(removeMediaEverywhere(randomUUID(), bucket(randomBytes(32).toString("hex")), diskStorage(dir))).rejects.toThrow(
      /remove failed \(HTTP 403\)/,
    );
  });
});
