import { describe, expect, it } from "vitest";
import { redact } from "@/server/log";

describe("redact()", () => {
  it("masks emails and replaces secret-looking keys", () => {
    expect(redact({ note: "sent to rahul@shop.in", approvalCode: "482913" })).toEqual({
      note: "sent to r•••@shop.in",
      approvalCode: "[redacted]",
    });
  });

  it("masks an email that crosses the 2,000-character cut of a long string", () => {
    const out = redact(`${"x ".repeat(995)}rahul.sharma@shop.in ${"y".repeat(5000)}`) as string;
    expect(out).not.toContain("rahul.sharma");
    expect(out).toHaveLength(2001);
    expect(out.endsWith("r•••@shop.…")).toBe(true);
  });

  it("redacts a 200 KB string without an @ in well under 50 ms", () => {
    const text = "a".repeat(200_000);
    const start = performance.now();
    const out = redact(text) as string;
    expect(performance.now() - start).toBeLessThan(50);
    expect(out).toBe(`${"a".repeat(2000)}…`);
  });
});
