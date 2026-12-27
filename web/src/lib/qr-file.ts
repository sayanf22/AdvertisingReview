import QRCode from "qrcode";
import { qrUrl } from "./codes";

/**
 * The QR of a card as a file: SVG (vector, for print) or a 1200 px PNG. Both encode the card's /q link,
 * the same one printed on the card, so a downloaded QR opens what the printed card opens.
 */

export const qrSvg = (publicId: string) => QRCode.toString(qrUrl(publicId), { type: "svg", margin: 2, errorCorrectionLevel: "M" });

export const qrPngDataUrl = (publicId: string) => QRCode.toDataURL(qrUrl(publicId), { width: 1200, margin: 2 });

function save(href: string, name: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}

/** Saves `{publicId}.svg` or `{publicId}.png` in the browser. */
export async function downloadQr(publicId: string, type: "png" | "svg") {
  if (type === "png") return save(await qrPngDataUrl(publicId), `${publicId}.png`);
  const href = URL.createObjectURL(new Blob([await qrSvg(publicId)], { type: "image/svg+xml" }));
  save(href, `${publicId}.svg`);
  URL.revokeObjectURL(href);
}
