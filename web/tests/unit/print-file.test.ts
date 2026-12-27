import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { buildPrintFile } from "@/server/cards/print-file";

/**
 * The print file is built inside the Next.js process (POST /api/owner/batches/{id}/print-file), so it
 * must hand the event loop back while it works: /q and /t scans can't wait seconds behind a download.
 */
describe("print file build", () => {
  it("keeps the event loop answering while a large batch is built", async () => {
    const cards = Array.from({ length: 2000 }, (_, i) => ({ publicId: i.toString(32).toUpperCase().padStart(12, "0").replace(/[ILOU]/g, "X") }));
    let last = performance.now();
    let longest = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
    }, 5);
    const started = performance.now();
    const zip = await buildPrintFile({ id: "b", code: "B-0001", name: "Test" }, cards, "https://designtotap.in");
    const took = performance.now() - started;
    clearInterval(timer);

    const files = unzipSync(zip);
    expect(Object.keys(files).sort()).toEqual(["B-0001-cards.csv", "B-0001-cards.pdf"]);
    // Without yielding, the whole build (well over a second for 2,000 cards) is one block.
    expect(took).toBeGreaterThan(longest * 3);
    expect(longest).toBeLessThan(250);
  });
});
