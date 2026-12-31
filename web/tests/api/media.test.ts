import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { stopBoss } from "@/server/boss";
import { withSystem } from "@/server/db/context";
import { media, profiles } from "@/server/db/schema";
import { collectMedia } from "@/server/media/gc";
import { Client } from "../support/http";
import { onboard, pageUser, publish, saveDraft, upload, visit, type PageUser } from "../support/pages";

/**
 * Phase D, uploads (plan threat 21, sec doc 6b-1, D18; section 15 row "Upload a renamed .html as .png").
 */

afterAll(async () => {
  await stopBoss();
});

const mediaDir = () => inject("stack").env.MEDIA_DIR!;
const stored = (id: string) => path.join(mediaDir(), `${id}.webp`);
const storedSmall = (id: string) => path.join(mediaDir(), `${id}-320.webp`);
const HEADERS = ["content-type", "x-content-type-options", "cache-control", "content-security-policy", "cross-origin-resource-policy"];
const headersOf = (res: Response) => Object.fromEntries(HEADERS.map((h) => [h, res.headers.get(h)]));
const solid = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 30 } } });

let owner: PageUser;
beforeAll(async () => {
  owner = await pageUser();
});

describe("POST /api/me/media", () => {
  it("re-encodes a PNG to WebP under the kind's size cap, with a random name, served with nosniff", async () => {
    const res = await upload(owner.client, await solid(1000, 800).png().toBuffer(), { kind: "logo" });
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^\/media\/[0-9a-f-]{36}\.webp$/);
    expect(res.body).toMatchObject({ kind: "logo", width: 512, height: 410 });

    const meta = await sharp(readFileSync(stored(res.body.id!))).metadata();
    expect(meta).toMatchObject({ format: "webp", width: 512, height: 410 });

    const served = await fetch(`${owner.client.base}${res.body.url}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/webp");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("cache-control")).toContain("immutable");
    expect(served.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(Buffer.from(await served.arrayBuffer()).equals(readFileSync(stored(res.body.id!)))).toBe(true);
  });

  it("strips EXIF (and applies its rotation) from a JPEG", async () => {
    const input = await solid(200, 100)
      .jpeg()
      .withExif({ IFD0: { Copyright: "Secret Owner Copyright", Artist: "Secret Artist Name" } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const res = await upload(owner.client, input, { kind: "dish", type: "image/jpeg", name: "dish.jpg" });
    expect(res.status).toBe(201);
    const file = readFileSync(stored(res.body.id!));
    const meta = await sharp(file).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect([meta.width, meta.height]).toEqual([100, 200]);
    expect(file.includes("Secret Owner Copyright")).toBe(false);
  });

  it("accepts WebP and caps menu pages at 2000 px", async () => {
    const res = await upload(owner.client, await solid(2400, 3000).webp().toBuffer(), { kind: "menu_page", type: "image/webp" });
    expect(res.status).toBe(201);
    expect(res.body.height).toBe(2000);
    expect(res.body.width).toBe(1600);
  });

  it("refuses files that aren't PNG, JPEG or WebP by their bytes, whatever the name and type say", async () => {
    const fakes: [string, Uint8Array][] = [
      ["html", Buffer.from("<!doctype html><script>alert(document.cookie)</script>")],
      ["svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>')],
      ["pdf", Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF")],
      ["heic", Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypheic\0\0\0\0mif1heic")])],
      ["gif", Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x00\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;", "latin1")],
      ["truncated png", Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("not really an image")])],
    ];
    for (const [what, bytes] of fakes) {
      const res = await upload(owner.client, bytes, { name: "photo.png", type: "image/png" });
      expect(res.status, what).toBe(415);
    }
  });

  it("refuses 2 MB + 1 byte", async () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(big);
    const res = await upload(owner.client, big);
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("This image is too big. The limit is 2 MB.");
  });

  it("refuses bad forms, visitors without a session and cross-site posts", async () => {
    const png = await solid(8, 8).png().toBuffer();
    expect((await upload(owner.client, png, { kind: "avatar" })).status).toBe(400);
    expect((await upload(owner.client, png, { kind: "" })).status).toBe(400);
    expect((await upload(owner.client, png, { extra: { userId: randomUUID() } })).status).toBe(400);
    expect((await upload(new Client(), png)).status).toBe(401);
    expect((await upload(owner.client, png, { origin: "https://evil.example" })).status).toBe(403);
  });

  it("serves only strict {uuid}.webp names", async () => {
    const base = owner.client.base;
    for (const name of [`${randomUUID()}.webp`, `${randomUUID()}.png`, `${randomUUID().toUpperCase()}.webp`, "..%2F..%2Fpackage.json", "%2e%2e%2fserver.log"]) {
      expect((await fetch(`${base}/media/${name}`)).status, name).toBe(404);
    }
  });

  it("serves only files with a media row (a stray file, or one whose row is gone, answers 404)", async () => {
    const id = randomUUID();
    writeFileSync(stored(id), "x");
    const res = await fetch(`${owner.client.base}/media/${id}.webp`);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("stores a 320 px copy of a dish photo and serves it at {uuid}-320.webp; the quota counts both files", async () => {
    const page = await pageUser();
    const res = await upload(page.client, await solid(900, 600).jpeg().toBuffer(), { kind: "dish", type: "image/jpeg", name: "dish.jpg" });
    expect(res.status).toBe(201);
    const id = res.body.id!;
    const main = readFileSync(stored(id));
    const small = readFileSync(storedSmall(id));
    expect(await sharp(main).metadata()).toMatchObject({ format: "webp", width: 800, height: 533 });
    const meta = await sharp(small).metadata();
    expect(meta.format).toBe("webp");
    expect(Math.max(meta.width!, meta.height!)).toBe(320);

    const [row] = await withSystem((tx) => tx.select({ bytes: media.bytes }).from(media).where(eq(media.id, id)));
    expect(row!.bytes).toBe(main.length + small.length);
    expect(res.body.bytes).toBe(main.length + small.length);

    const full = await fetch(`${page.client.base}/media/${id}.webp`);
    const served = await fetch(`${page.client.base}/media/${id}-320.webp`);
    expect(served.status).toBe(200);
    expect(headersOf(served)).toEqual(headersOf(full));
    expect(Buffer.from(await served.arrayBuffer()).equals(small)).toBe(true);
  });

  it("answers {uuid}-320.webp with the full image when there is no small copy (logos, older uploads)", async () => {
    const page = await pageUser();
    const res = await upload(page.client, await solid(600, 600).png().toBuffer(), { kind: "logo" });
    expect(res.status).toBe(201);
    const id = res.body.id!;
    expect(existsSync(storedSmall(id))).toBe(false);
    const served = await fetch(`${page.client.base}/media/${id}-320.webp`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/webp");
    expect(served.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await served.arrayBuffer()).equals(readFileSync(stored(id)))).toBe(true);

    const unknown = await fetch(`${page.client.base}/media/${randomUUID()}-320.webp`);
    expect(unknown.status).toBe(404);
    expect(unknown.headers.get("cache-control")).toBe("no-store");
    for (const name of [`${id}-640.webp`, `${id}-320.png`, `${id}--320.webp`, `${id}-320.webp.tmp-ab`]) {
      expect((await fetch(`${page.client.base}/media/${name}`)).status, name).toBe(404);
    }
  });

  it("limits uploads to 20 an hour and 50 MB stored per user", async () => {
    const page = await pageUser();
    const png = await solid(8, 8).png().toBuffer();
    const statuses = [];
    for (let i = 0; i < 21; i++) statuses.push((await upload(page.client, png)).status);
    expect(statuses.slice(0, 20).every((s) => s === 201)).toBe(true);
    expect(statuses[20]).toBe(429);

    const full = await pageUser();
    await withSystem((tx) => tx.insert(media).values({ userId: full.user.id, kind: "gallery", bytes: 50 * 1024 * 1024, width: 1, height: 1 }));
    const res = await upload(full.client, png);
    expect(res.status).toBe(429);
    expect(res.body.error).toContain("50 MB");
  });

  it("uploaded images can be used on the user's own page only", async () => {
    const mine = await pageUser();
    const other = await pageUser();
    const draft = await onboard(mine);
    const otherDraft = await onboard(other);
    const res = await upload(mine.client, await solid(300, 300).png().toBuffer(), { kind: "gallery" });
    expect((await saveDraft(other, { ...otherDraft, gallery: [{ id: "g1", label: "Stolen", src: res.body.url }] })).status).toBe(400);
    expect((await saveDraft(mine, { ...draft, gallery: [{ id: "g1", label: "Counter", src: res.body.url }] })).status).toBe(200);
    expect((await publish(mine)).status).toBe(200);
    expect((await visit(mine.slug)).html).toContain(res.body.url!);
  });
});

describe("media.gc", () => {
  it("deletes unused uploads and stray files after 24 hours, keeps used and recent ones", async () => {
    const page = await pageUser();
    const draft = await onboard(page);
    const old = new Date(Date.now() - 2 * 864e5);
    const rows = await withSystem((tx) =>
      tx
        .insert(media)
        .values([
          { userId: page.user.id, kind: "logo", bytes: 10, width: 1, height: 1, createdAt: old },
          { userId: page.user.id, kind: "logo", bytes: 10, width: 1, height: 1, createdAt: old },
          { userId: page.user.id, kind: "logo", bytes: 10, width: 1, height: 1 },
        ])
        .returning({ id: media.id }),
    );
    const [unused, used, recent] = rows.map((r) => r.id);
    for (const id of [unused!, used!, recent!]) writeFileSync(stored(id), "x");
    for (const id of [unused!, used!]) writeFileSync(storedSmall(id), "x");
    await withSystem((tx) => tx.update(profiles).set({ draft: { ...draft, logoUrl: `/media/${used}.webp` } }).where(eq(profiles.id, page.profileId)));
    const strayOld = stored(randomUUID());
    const strayNew = stored(randomUUID());
    const straySmall = storedSmall(randomUUID());
    writeFileSync(strayOld, "x");
    writeFileSync(strayNew, "x");
    writeFileSync(straySmall, "x");
    utimesSync(strayOld, old, old);
    utimesSync(straySmall, old, old);

    const result = await collectMedia();
    expect(result.rows).toBeGreaterThanOrEqual(1);
    const left = await withSystem((tx) => tx.select({ id: media.id }).from(media).where(eq(media.userId, page.user.id)));
    expect(left.map((r) => r.id).sort()).toEqual([used!, recent!].sort());
    expect(existsSync(stored(unused!))).toBe(false);
    expect(existsSync(storedSmall(unused!))).toBe(false);
    expect(existsSync(stored(used!))).toBe(true);
    expect(existsSync(storedSmall(used!))).toBe(true);
    expect(existsSync(straySmall)).toBe(false);
    expect(existsSync(stored(recent!))).toBe(true);
    expect(existsSync(strayOld)).toBe(false);
    expect(existsSync(strayNew)).toBe(true);
  });
});
