import QRCode from "qrcode";
import { describe, expect, it } from "vitest";
import { qrUrl } from "@/lib/codes";
import { qrPngDataUrl, qrSvg } from "@/lib/qr-file";

const ID = "7K3M9P2QXH4T";

describe("QR files", () => {
  it("the SVG is the card's /q link, with the options My QR has always used", async () => {
    const svg = await qrSvg(ID);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toBe(await QRCode.toString(qrUrl(ID), { type: "svg", margin: 2, errorCorrectionLevel: "M" }));
    expect(svg).not.toBe(await QRCode.toString(qrUrl("0123456789AB"), { type: "svg", margin: 2, errorCorrectionLevel: "M" }));
  });

  it("the PNG is a data URL of the same link", async () => {
    const png = await qrPngDataUrl(ID);
    expect(png.startsWith("data:image/png;base64,")).toBe(true);
    expect(png).toBe(await QRCode.toDataURL(qrUrl(ID), { width: 1200, margin: 2 }));
  });
});
