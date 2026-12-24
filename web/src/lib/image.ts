"use client";

import { api } from "./api";

/** What an image is for (the server re-encodes each kind with its own size cap). */
export type MediaKind = "logo" | "bg" | "gallery" | "menu_page" | "dish";

const ALLOWED = ["image/png", "image/jpeg", "image/webp"];
const MAX_INPUT = 8 * 1024 * 1024;
/** The server's limit per file (MAX_UPLOAD_BYTES in src/server/media/store.ts). */
const MAX_UPLOAD = 2 * 1024 * 1024;
/** Longest side after the in-browser resize, per kind. Keeps uploads far under the server's 2 MB cap. */
const MAX_SIDE: Record<MediaKind, number> = { logo: 480, bg: 1280, gallery: 1080, menu_page: 1600, dish: 640 };
/**
 * The browser's file is only the upload: the server decodes it and makes the stored WebP. So it is encoded
 * close to lossless and the server's encode is the only one that shows (two visible lossy steps in a row
 * add up). A 12 MP phone photo goes up as about 400 KB at 1600 px (tests/e2e/media-quality.spec.ts).
 */
const UPLOAD_QUALITY = 0.95;
/** Only when a very noisy photo comes out over the 2 MB limit at UPLOAD_QUALITY. */
const SMALLER_QUALITY = 0.82;

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

function opaque(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/**
 * WebP where the browser can encode it. Safari (so every browser on iPhone) can't and hands back a PNG,
 * which for a photo is often over the 2 MB limit: there an image without transparency goes as JPEG, and
 * only one with transparent pixels (a logo) stays PNG.
 */
async function encode(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, sourceType: string, quality: number) {
  const blob = await toBlob(canvas, "image/webp", quality);
  if (!blob || blob.type === "image/webp") return blob;
  if (sourceType === "image/jpeg" || opaque(ctx, canvas.width, canvas.height)) return toBlob(canvas, "image/jpeg", quality);
  return blob;
}

async function resize(file: File, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("That file is not a readable image.");
  });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  // The default ("low") smoothing skips source pixels when a phone photo shrinks 3 times or more, which
  // leaves jagged text and moiré. "high" averages them.
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  let blob = await encode(canvas, ctx, file.type, UPLOAD_QUALITY);
  if (blob && blob.size > MAX_UPLOAD && blob.type !== "image/png") blob = await encode(canvas, ctx, file.type, SMALLER_QUALITY);
  if (!blob) throw new Error("That file is not a readable image.");
  return blob;
}

const NAMES: Record<string, string> = { "image/webp": "image.webp", "image/jpeg": "image.jpg" };

/**
 * Checks the type, resizes and re-encodes the image in the browser, then uploads it
 * (POST /api/me/media). The server sniffs the bytes, re-encodes it again with sharp, strips metadata
 * and stores it under a random name. Returns the `/media/{uuid}.webp` path to put in the page.
 */
export async function uploadImage(file: File, kind: MediaKind): Promise<string> {
  if (!ALLOWED.includes(file.type)) throw new Error("Use a PNG, JPG or WebP image.");
  if (file.size > MAX_INPUT) throw new Error("Keep the image under 8 MB.");
  const blob = await resize(file, MAX_SIDE[kind]);
  const form = new FormData();
  form.append("file", blob, NAMES[blob.type] ?? "image.png");
  form.append("kind", kind);
  const res = await api<{ url: string }>("/api/me/media", { method: "POST", body: form });
  return res.url;
}
