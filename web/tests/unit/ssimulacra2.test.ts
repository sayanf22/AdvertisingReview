import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { decodeRgb, ssimulacra2 } from "../support/ssimulacra2";

/**
 * The SSIMULACRA 2.1 port used by the upload quality tests (tests/support/ssimulacra2.ts), checked against
 * the reference vector of github.com/rust-av/ssimulacra2 (ssimulacra2_bin/tests/fixtures, BSD-2-Clause).
 */

const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "..", "fixtures", name));

describe("SSIMULACRA 2.1", () => {
  it("scores the reference vector like ssimulacra2_rs (95.30053)", async () => {
    const source = await decodeRgb(fixture("untagged.png"));
    const distorted = await decodeRgb(fixture("untagged_distorted.png"));
    expect(ssimulacra2(source, distorted)).toBeCloseTo(95.30053, 3);
  });

  it("gives 100 for identical images and refuses images of different sizes", async () => {
    const source = await decodeRgb(fixture("untagged.png"));
    expect(ssimulacra2(source, source)).toBe(100);
    const smaller = await decodeRgb(fixture("untagged.png"), { width: 32, height: 32 });
    expect(() => ssimulacra2(source, smaller)).toThrow(/sizes must match/);
  });

  it("ranks stronger JPEG compression of a real photo lower", async () => {
    const crop = await sharp(fixture("phone-photo-menu.jpg")).rotate().extract({ left: 800, top: 1400, width: 512, height: 512 }).png().toBuffer();
    const source = await decodeRgb(crop);
    const scores = [];
    for (const quality of [95, 80, 50, 20]) {
      scores.push(ssimulacra2(source, await decodeRgb(await sharp(crop).jpeg({ quality }).toBuffer())));
    }
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(scores[0]).toBeGreaterThan(80);
    expect(scores[3]).toBeLessThan(50);
  }, 30_000);
});
