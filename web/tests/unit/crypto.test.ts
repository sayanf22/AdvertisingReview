import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { ALPHABET, CARD_CODE_LENGTH, ID_LENGTH, normalizeCode } from "@/lib/codes";
import {
  decrypt,
  encrypt,
  hkdf,
  hmac,
  hmacWithKey,
  printFileKey,
  randomCrockford,
  randomDigits,
  randomToken,
  safeEqual,
  sha256,
} from "@/server/crypto";
import { applyTestEnv } from "../support/test-env";

beforeAll(() => applyTestEnv());

describe("random ids and codes", () => {
  it("QR ids are 12 Crockford characters and survive normalizeCode", () => {
    for (let i = 0; i < 200; i++) {
      const id = randomCrockford(ID_LENGTH);
      expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
      expect(normalizeCode(id)).toBe(id);
    }
  });

  it("card codes are 8 Crockford characters", () => {
    expect(randomCrockford(CARD_CODE_LENGTH)).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  });

  it("uses every one of the 32 symbols roughly equally", () => {
    const counts = new Map<string, number>();
    const sample = Array.from({ length: 1000 }, () => randomCrockford(32)).join("");
    for (const ch of sample) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    expect(counts.size).toBe(32);
    const expected = sample.length / 32; // 1000
    for (const ch of ALPHABET) {
      // 5 standard deviations either side; a biased generator falls far outside this band.
      expect(Math.abs(counts.get(ch)! - expected)).toBeLessThan(5 * Math.sqrt(expected));
    }
  });

  it("approval codes are 6 digits, keep leading zeros and vary", () => {
    const codes = Array.from({ length: 500 }, () => randomDigits(6));
    for (const c of codes) expect(c).toMatch(/^\d{6}$/);
    expect(new Set(codes).size).toBeGreaterThan(490);
    const firstDigits = new Set(codes.map((c) => c[0]));
    expect(firstDigits.has("0")).toBe(true);
  });

  it("tokens are 32 random bytes in base64url", () => {
    const t = randomToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(t, "base64url")).toHaveLength(32);
    expect(randomToken()).not.toBe(t);
  });

  it("rejects bad lengths", () => {
    expect(() => randomCrockford(0)).toThrow();
    expect(() => randomDigits(13)).toThrow();
  });
});

describe("keyed hashes", () => {
  it("hmac joins parts with ':' and is keyed", () => {
    const key = randomBytes(32);
    expect(hmacWithKey(key, "AB12", "CD34")).toEqual(hmacWithKey(key, "AB12:CD34"));
    expect(hmacWithKey(key, "AB12", "CD34")).not.toEqual(hmacWithKey(randomBytes(32), "AB12", "CD34"));
  });

  it("only the last part may contain ':'", () => {
    const key = randomBytes(32);
    expect(() => hmacWithKey(key, "a:b", "c")).toThrow();
    expect(hmacWithKey(key, "ip", "2001:db8::1")).toHaveLength(32);
  });

  it("pepper HMAC differs from the derived keys", () => {
    const pepper = hmac("pepper", "7K3M9P2QXH4T", "ABCD1234");
    expect(pepper).toHaveLength(32);
    expect(pepper).not.toEqual(hmac("ip", "7K3M9P2QXH4T", "ABCD1234"));
    expect(hmac("ip", "203.0.113.9")).not.toEqual(hmac("email", "203.0.113.9"));
  });

  it("hkdf gives a stable 32-byte key per label", () => {
    expect(hkdf("job-payload")).toHaveLength(32);
    expect(hkdf("job-payload")).toEqual(hkdf("job-payload"));
    expect(hkdf("job-payload")).not.toEqual(hkdf("other"));
  });

  it("safeEqual compares in constant time and handles length differences", () => {
    const a = sha256("x");
    expect(safeEqual(a, sha256("x"))).toBe(true);
    expect(safeEqual(a, sha256("y"))).toBe(false);
    expect(safeEqual(a, a.subarray(0, 16))).toBe(false);
  });
});

describe("AES-256-GCM", () => {
  const key = randomBytes(32);

  it("round-trips with and without AAD", () => {
    expect(decrypt(key, encrypt(key, "hello")).toString()).toBe("hello");
    expect(decrypt(key, encrypt(key, "hello", "batch:1"), "batch:1").toString()).toBe("hello");
  });

  it("uses a fresh IV each time", () => {
    expect(encrypt(key, "same")).not.toEqual(encrypt(key, "same"));
  });

  it("fails on any tampered byte, wrong key or wrong AAD", () => {
    const blob = encrypt(key, "print file", "batch:1");
    for (const index of [0, 12, 28, blob.length - 1]) {
      const bad = Buffer.from(blob);
      bad[index]! ^= 0x01;
      expect(() => decrypt(key, bad, "batch:1")).toThrow();
    }
    expect(() => decrypt(randomBytes(32), blob, "batch:1")).toThrow();
    expect(() => decrypt(key, blob, "batch:2")).toThrow();
    expect(() => decrypt(key, blob.subarray(0, 20))).toThrow();
  });

  it("refuses keys that are not 32 bytes", () => {
    expect(() => encrypt(randomBytes(16), "x")).toThrow();
  });

  it("PRINT_FILE_KEY decodes to a 32-byte key", () => {
    expect(printFileKey()).toHaveLength(32);
  });
});
