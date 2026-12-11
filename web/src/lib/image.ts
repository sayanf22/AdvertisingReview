"use client";

const ALLOWED = ["image/png", "image/jpeg", "image/webp"];
const MAX_INPUT = 8 * 1024 * 1024;

/**
 * Demo upload: checks the type, then resizes and re-encodes the image in the browser to a WebP data URL.
 * Re-encoding drops any embedded payload or metadata. The backend repeats all of this with sharp
 * and stores the file under a random name (docs/qr-claim-implementation-plan.md, threat 21).
 */
export async function fileToDataUrl(file: File, maxSide: number): Promise<string> {
  if (!ALLOWED.includes(file.type)) throw new Error("Use a PNG, JPG or WebP image.");
  if (file.size > MAX_INPUT) throw new Error("Keep the image under 8 MB.");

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
  return canvas.toDataURL("image/webp", 0.82);
}
