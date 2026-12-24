import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { resumeAt } from "@/server/email/quota";
import { verifySvixSignature } from "@/server/email/webhook";

// Svix's published example (https://docs.svix.com/receiving/verifying-payloads/how-manual).
const EXAMPLE = {
  secret: "whsec_plJ3nmyCDGBKInavdOK15jsl",
  payload: '{"event_type":"ping","data":{"success":true}}',
  headers: { id: "msg_loFOjxBNrRLzqYUf", timestamp: "1731705121", signature: "v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=" },
};
const AT = Number(EXAMPLE.headers.timestamp) * 1000;

describe("Resend webhook signature (Svix)", () => {
  it("accepts Svix's example signature at its own time", () => {
    expect(verifySvixSignature(EXAMPLE.payload, EXAMPLE.headers, EXAMPLE.secret, AT)).toBe(true);
  });

  it("accepts it among several signatures, in any position", () => {
    const signature = `v1,bm9ldHUjKzFob2VudXRob2VodWUzMjRvdWVvdW9ldQo= ${EXAMPLE.headers.signature} v2,MzJsNDk4MzI0K2VvdSMjMTEjQEBAQDEyMzMzMzEyMwo=`;
    expect(verifySvixSignature(EXAMPLE.payload, { ...EXAMPLE.headers, signature }, EXAMPLE.secret, AT)).toBe(true);
  });

  it("refuses a changed body, id, timestamp or secret, and other versions", () => {
    const ok = (body: string, headers: typeof EXAMPLE.headers, secret = EXAMPLE.secret) => verifySvixSignature(body, headers, secret, AT);
    expect(ok(`${EXAMPLE.payload} `, EXAMPLE.headers)).toBe(false);
    expect(ok(EXAMPLE.payload, { ...EXAMPLE.headers, id: "msg_other" })).toBe(false);
    expect(ok(EXAMPLE.payload, { ...EXAMPLE.headers, timestamp: "1731705122" })).toBe(false);
    expect(ok(EXAMPLE.payload, EXAMPLE.headers, "whsec_b3RoZXJzZWNyZXRvdGhlcnNlY3JldA==")).toBe(false);
    expect(ok(EXAMPLE.payload, { ...EXAMPLE.headers, signature: EXAMPLE.headers.signature.replace("v1,", "v2,") })).toBe(false);
    expect(ok(EXAMPLE.payload, { ...EXAMPLE.headers, signature: "" })).toBe(false);
    expect(ok(EXAMPLE.payload, { ...EXAMPLE.headers, timestamp: "not-a-time" })).toBe(false);
  });

  it("refuses a signed timestamp more than 5 minutes from the clock (replays)", () => {
    const secret = `whsec_${Buffer.alloc(24, 3).toString("base64")}`;
    const sign = (ts: number) => {
      const timestamp = String(ts);
      const sig = createHmac("sha256", Buffer.alloc(24, 3)).update(`msg_1.${timestamp}.{}`).digest("base64");
      return { id: "msg_1", timestamp, signature: `v1,${sig}` };
    };
    const now = Date.now();
    const s = Math.floor(now / 1000);
    expect(verifySvixSignature("{}", sign(s), secret, now)).toBe(true);
    expect(verifySvixSignature("{}", sign(s - 299), secret, now)).toBe(true);
    expect(verifySvixSignature("{}", sign(s - 301), secret, now)).toBe(false);
    expect(verifySvixSignature("{}", sign(s + 301), secret, now)).toBe(false);
  });
});

describe("Resend quota pause", () => {
  it("daily: 2 minutes after the next 00:00 UTC; monthly: probe again in 6 hours", () => {
    const now = Date.UTC(2026, 11, 24, 18, 30); // 24 Dec 2026, 18:30 UTC
    expect(resumeAt("daily", now).toISOString()).toBe("2026-12-25T00:02:00.000Z");
    expect(resumeAt("daily", Date.UTC(2026, 11, 31, 23, 59)).toISOString()).toBe("2027-01-01T00:02:00.000Z");
    expect(resumeAt("monthly", now).toISOString()).toBe("2026-12-25T00:30:00.000Z");
  });
});
