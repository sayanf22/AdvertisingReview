"use client";

import { api } from "./api";

/** What an image is for (the server re-encodes each kind with its own size cap). */
export type MediaKind = "logo" | "bg" | "gallery" | "menu_page" | "dish";

const ALLOWED = ["image/png", "image/jpeg", "image/webp"];
const MAX_INPUT = 8 * 1024 * 1024;
/** Longest side after the in-browser resize, per kind. Keeps uploads far under the server's 2 MB cap. */
const MAX_SIDE: Record<MediaKind, number> = { logo: 480, bg: 1280, gallery: 1080, menu_page: 1600, dish: 640 };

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
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.82));
  if (!blob) throw new Error("That file is not a readable image.");
  return blob;
}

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
  form.append("file", blob, blob.type === "image/webp" ? "image.webp" : "image.png");
  form.append("kind", kind);
  const res = await api<{ url: string }>("/api/me/media", { method: "POST", body: form });
  return res.url;
}
