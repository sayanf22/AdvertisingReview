import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { brand } from "@/lib/brand";
import { SHARE_IMAGE } from "@/lib/seo";

/**
 * The share image for link previews (WhatsApp, Facebook, X, LinkedIn) and og:image. Built once at build
 * time (no request data), so a crawler never makes the server render it. Poppins (SIL OFL, ./_og/OFL.txt)
 * is the site's font; the image renderer needs TTF files, not the woff2 that next/font serves.
 */
export const alt = SHARE_IMAGE.alt;
export const size = { width: SHARE_IMAGE.width, height: SHARE_IMAGE.height };
export const contentType = SHARE_IMAGE.type;

const font = (file: string) => readFile(path.join(process.cwd(), "src/app/_og", file));

/** The logo mark (src/app/icon.svg) drawn with boxes: 32 units, scaled. */
function Mark({ unit }: { unit: number }) {
  const box = (x: number, y: number, s: number, r: number, opacity = 1) => (
    <div style={{ position: "absolute", left: x * unit, top: y * unit, width: s * unit, height: s * unit, borderRadius: r * unit, background: "#ffffff", opacity }} />
  );
  return (
    <div style={{ position: "relative", display: "flex", width: 32 * unit, height: 32 * unit, borderRadius: 9 * unit, background: "#0a0a0a" }}>
      {box(7, 7, 7, 2)}
      {box(18, 7, 7, 2)}
      {box(7, 18, 7, 2)}
      {box(18, 18, 3, 1)}
      {box(22, 22, 3, 1)}
      {box(18, 22, 3, 1, 0.55)}
    </div>
  );
}

export default async function Image() {
  const [extraBold, medium] = await Promise.all([font("Poppins-ExtraBold.ttf"), font("Poppins-Medium.ttf")]);
  return new ImageResponse(
    (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: 80, background: "#ffffff", color: "#0a0a0a", fontFamily: "Poppins" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <Mark unit={3.5} />
          <div style={{ fontSize: 64, fontWeight: 800, letterSpacing: -2 }}>{brand.name}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 84, fontWeight: 800, lineHeight: 1.04, letterSpacing: -3 }}>One QR.</div>
          <div style={{ fontSize: 84, fontWeight: 800, lineHeight: 1.04, letterSpacing: -3, color: "#555555" }}>A living business page.</div>
          <div style={{ marginTop: 28, fontSize: 32, fontWeight: 500, color: "#333333" }}>QR and NFC cards for menus, profiles, businesses and cars.</div>
        </div>
        <div style={{ display: "flex", fontSize: 30, fontWeight: 500, color: "#555555" }}>{brand.domain}</div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Poppins", data: extraBold, weight: 800, style: "normal" },
        { name: "Poppins", data: medium, weight: 500, style: "normal" },
      ],
    },
  );
}
