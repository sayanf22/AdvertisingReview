import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { reencode } from "@/server/media/store";
import { decodeRgb, ssimulacra2 } from "../support/ssimulacra2";

/**
 * The server's re-encode on a real full-size phone photo (sec doc 6b-1): 12 MP Samsung Galaxy S9+ JPEG of a
 * printed menu, with GPS in its EXIF (tests/fixtures/README.md). Scored with SSIMULACRA 2.1 against the same
 * photo resized the same way without compression; 80 or more is "not noticeable side by side at 1:1".
 * The browser path (resize in the browser first) is measured in tests/e2e/media-quality.spec.ts.
 */

const photo = readFileSync(path.join(import.meta.dirname, "..", "fixtures", "phone-photo-menu.jpg"));

describe("media re-encode on a 12 MP phone photo", () => {
  it("stores a menu page about 10 times smaller than the photo with no visible loss, rotated and without metadata", async () => {
    expect(photo.length).toBe(3_707_254);
    expect((await sharp(photo).metadata()).exif).toBeDefined();

    const out = await reencode(photo, "menu_page");
    expect([out.width, out.height]).toEqual([1500, 2000]); // EXIF orientation 6 applied, long side capped
    expect(out.data.length).toBeLessThan(400_000); // 363,020 bytes with sharp 0.35.6
    const meta = await sharp(out.data).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.exif, meta.icc, meta.xmp]).toEqual([undefined, undefined, undefined]);

    const score = ssimulacra2(await decodeRgb(photo, { width: 1500, height: 2000 }), await decodeRgb(out.data));
    console.log(`menu_page via the server only: ${out.data.length} bytes, SSIMULACRA2 ${score.toFixed(2)}`);
    expect(score).toBeGreaterThanOrEqual(80);
  }, 60_000);
});
