import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { decodeRgb, ssimulacra2 } from "../support/ssimulacra2";
import { fixture, newContext, userSignIn, WEB_DIR, type UserFixture } from "./support/helpers";

/**
 * Image uploads with a real full-size phone photo (sec doc 6b-1): the editor shrinks and encodes it in the
 * browser (src/lib/image.ts), the server re-encodes it (src/server/media/store.ts), and the stored file is
 * measured: bytes, and SSIMULACRA 2.1 against the same photo resized in the same browser without
 * compression. 80 or more is "not noticeable side by side at 1:1" (tests/support/ssimulacra2.ts).
 * The photo: 12 MP Samsung Galaxy S9+ JPEG of a printed menu, CC0 (tests/fixtures/README.md).
 */

const PHOTO = readFileSync(path.join(WEB_DIR, "tests", "fixtures", "phone-photo-menu.jpg"));
const MAX_UPLOAD = 2 * 1024 * 1024;

async function onboardMenu(page: Page, user: UserFixture) {
  await userSignIn(page, user.email, user.password);
  await expect(page).toHaveURL(/\/dashboard\/start$/);
  await page.getByRole("button", { name: "QR Menu", exact: true }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Start editing" }).click();
  await expect(page).toHaveURL(/\/dashboard\/editor$/);
}

type Uploaded = { sentType: string; sentBytes: number; stored: Buffer };

/** Picks a file in `input`, and returns what the browser sent and the file the server stored. */
async function upload(page: Page, input: Locator, file: { name: string; mimeType: string; buffer: Buffer }): Promise<Uploaded> {
  const isUpload = (url: string, method: string) => url.endsWith("/api/me/media") && method === "POST";
  const request = page.waitForRequest((r) => isUpload(r.url(), r.method()));
  const response = page.waitForResponse((r) => isUpload(r.url(), r.request().method()));
  await input.setInputFiles(file);
  const body = (await request).postDataBuffer()!;
  const res = await response;
  expect(res.status()).toBe(201);
  const { url } = (await res.json()) as { url: string };
  expect(url).toMatch(/^\/media\/[0-9a-f-]{36}\.webp$/);
  const stored = await (await page.request.get(url)).body();
  const sentType = /Content-Type: (image\/[a-z]+)/i.exec(body.toString("latin1", 0, 400))?.[1] ?? "";
  return { sentType, sentBytes: body.length, stored };
}

/** The photo resized like src/lib/image.ts but kept lossless: the reference for the score. */
async function losslessResize(page: Page, maxSide: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ b64, maxSide }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const bitmap = await createImageBitmap(new File([bytes], "photo.jpg", { type: "image/jpeg" }));
      const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext("2d")!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
      const buf = new Uint8Array(await blob!.arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    },
    { b64: PHOTO.toString("base64"), maxSide },
  );
  return Buffer.from(b64, "base64");
}

async function score(reference: Buffer, stored: Buffer) {
  return ssimulacra2(await decodeRgb(reference), await decodeRgb(stored));
}

const photoFile = { name: "IMG_20240730_174954.jpg", mimeType: "image/jpeg", buffer: PHOTO };
const menuPageInput = (page: Page) => page.locator('section[aria-labelledby="menu-upload-title"] input[type="file"]');

/** Opens the Header section; its logo input is the only file input once the section list has animated out. */
async function logoInput(page: Page) {
  await page.getByRole("button", { name: /^Header/ }).click();
  await expect(page.locator("#menu-upload-title")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Upload", exact: true })).toBeVisible();
  return page.locator('input[type="file"]').first();
}

test("a full-size phone photo is stored small with no visible loss, as a menu page and as a logo", async ({ browser }) => {
  test.setTimeout(240_000);
  const user = fixture<UserFixture>("page-user", "+919876543210");
  const { context, page, cspErrors } = await newContext(browser);
  await onboardMenu(page, user);

  const menu = await upload(page, menuPageInput(page), photoFile);
  expect(menu.sentType).toBe("image/webp");
  expect(menu.sentBytes).toBeLessThan(MAX_UPLOAD);
  const menuMeta = await sharp(menu.stored).metadata();
  expect([menuMeta.format, menuMeta.width, menuMeta.height]).toEqual(["webp", 1200, 1600]);
  expect(menuMeta.exif).toBeUndefined();
  expect(menu.stored.length).toBeLessThan(300_000); // 258,338 bytes measured; the photo is 3,707,254
  const menuScore = await score(await losslessResize(page, 1600), menu.stored);
  console.log(`menu page: sent ${menu.sentBytes} bytes (${menu.sentType}), stored ${menu.stored.length} bytes, SSIMULACRA2 ${menuScore.toFixed(2)}`);
  expect(menuScore).toBeGreaterThanOrEqual(80);
  await expect(page.getByRole("list", { name: "Menu pages" }).getByRole("img")).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\.webp$/);

  // A 12 MP photo shrunk to 480 px: the old default smoothing skipped pixels and scored below 0 against a
  // lanczos3 resize (jagged text); averaging them scores about 49.
  const logo = await upload(page, await logoInput(page), photoFile);
  await expect(page.getByAltText("Logo preview")).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\.webp$/);
  const logoMeta = await sharp(logo.stored).metadata();
  expect([logoMeta.width, logoMeta.height]).toEqual([360, 480]);
  expect(logo.stored.length).toBeLessThan(40_000);
  const logoScore = await score(await losslessResize(page, 480), logo.stored);
  const lanczos = ssimulacra2(await decodeRgb(PHOTO, { width: 360, height: 480 }), await decodeRgb(logo.stored));
  console.log(`logo: stored ${logo.stored.length} bytes, SSIMULACRA2 ${logoScore.toFixed(2)} (vs a lanczos3 resize: ${lanczos.toFixed(2)})`);
  expect(logoScore).toBeGreaterThanOrEqual(80);
  expect(lanczos).toBeGreaterThan(40);

  expect(cspErrors).toEqual([]);
  await context.close();
});

test("a phone photo over 8 MB is shrunk in the browser below the 2 MB limit and accepted", async ({ browser }) => {
  test.setTimeout(240_000);
  // A 12 MP frame of gaussian noise with full chroma: about the worst case a camera hands over. At sigma 60 and
  // quality 98 it is 28 MB (over the 20 MB pre-check); sigma 20 at quality 92 is about 12.8 MB.
  let buffer = Buffer.alloc(0);
  for (const [width, height] of [[4032, 3024], [4800, 3600], [5600, 4200]]) {
    buffer = await sharp({ create: { width, height, channels: 3, background: "#808080", noise: { type: "gaussian", mean: 128, sigma: 20 } } })
      .jpeg({ quality: 92, chromaSubsampling: "4:4:4" })
      .toBuffer();
    if (buffer.length > 8 * 1024 * 1024) break;
  }
  expect(buffer.length).toBeGreaterThan(8 * 1024 * 1024);
  expect(buffer.length).toBeLessThan(20 * 1024 * 1024);

  const user = fixture<UserFixture>("page-user", "+919876543212");
  const { context, page, cspErrors } = await newContext(browser);
  await onboardMenu(page, user);

  const menu = await upload(page, menuPageInput(page), { name: "IMG_big.jpg", mimeType: "image/jpeg", buffer });
  console.log(`big photo: input ${buffer.length} bytes, sent ${menu.sentBytes} bytes (${menu.sentType}), stored ${menu.stored.length} bytes`);
  expect(menu.sentBytes).toBeLessThan(MAX_UPLOAD);
  expect(menu.sentType).toBe("image/webp");
  const meta = await sharp(menu.stored).metadata();
  expect(meta.format).toBe("webp");
  expect(Math.max(meta.width!, meta.height!)).toBeLessThanOrEqual(1600);

  expect(cspErrors).toEqual([]);
  await context.close();
});

test("on a browser that can't encode WebP (Safari, iPhone), photos go up as JPEG and transparent logos as PNG", async ({ browser }) => {
  test.setTimeout(240_000);
  const user = fixture<UserFixture>("page-user", "+919876543211");
  const { context, page, cspErrors } = await newContext(browser);
  // What Safari does: canvas.toBlob("image/webp") hands back a PNG.
  await context.addInitScript(() => {
    const toBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      toBlob.call(this, callback, type === "image/webp" ? "image/png" : type, quality);
    };
  });
  await onboardMenu(page, user);

  const menu = await upload(page, menuPageInput(page), photoFile);
  expect(menu.sentType).toBe("image/jpeg");
  expect(menu.sentBytes).toBeLessThan(MAX_UPLOAD);
  expect(menu.stored.length).toBeLessThan(300_000);
  const menuScore = await score(await losslessResize(page, 1600), menu.stored);
  console.log(`menu page without WebP in the browser: sent ${menu.sentBytes} bytes (${menu.sentType}), stored ${menu.stored.length} bytes, SSIMULACRA2 ${menuScore.toFixed(2)}`);
  expect(menuScore).toBeGreaterThanOrEqual(80);

  // Left half red, right half transparent: JPEG would turn the right half black.
  const raw = Buffer.alloc(300 * 200 * 4);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 150; x++) raw.set([220, 30, 30, 255], (y * 300 + x) * 4);
  const png = await sharp(raw, { raw: { width: 300, height: 200, channels: 4 } }).png().toBuffer();
  const logo = await upload(page, await logoInput(page), { name: "logo.png", mimeType: "image/png", buffer: png });
  expect(logo.sentType).toBe("image/png");
  await expect(page.getByAltText("Logo preview")).toHaveAttribute("src", /^\/media\/[0-9a-f-]{36}\.webp$/);
  const { data, info } = await sharp(logo.stored).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([300, 200]);
  const alpha = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
  expect([alpha(50, 100), alpha(250, 100)]).toEqual([255, 0]);

  expect(cspErrors).toEqual([]);
  await context.close();
});
