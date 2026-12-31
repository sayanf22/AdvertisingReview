import { beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { applyTestEnv } from "../support/test-env";

const ORIGIN = "http://localhost:3000";

beforeAll(() => applyTestEnv({ APP_URL: ORIGIN, NEXT_PUBLIC_APP_URL: ORIGIN, BETTER_AUTH_URL: ORIGIN, TRUST_PROXY: "1" }));

const post = (body: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/x`, { method: "POST", body, headers: { "content-type": "application/json", ...headers } });

describe("readJson", () => {
  const schema = z.strictObject({ email: z.email(), n: z.number().int().optional() });

  it("parses a valid body", async () => {
    const { readJson } = await import("@/server/http/request");
    await expect(readJson(post(JSON.stringify({ email: "a@b.in", n: 2 })), schema)).resolves.toEqual({ email: "a@b.in", n: 2 });
  });

  it.each([
    ["unknown field", post(JSON.stringify({ email: "a@b.in", admin: true }))],
    ["invalid JSON", post("{nope")],
    ["wrong type", post(JSON.stringify({ email: 5 }))],
    ["not JSON content type", new Request(`${ORIGIN}/api/x`, { method: "POST", body: "email=a@b.in", headers: { "content-type": "application/x-www-form-urlencoded" } })],
  ])("answers a generic 400 for %s", async (_label, req) => {
    const { readJson } = await import("@/server/http/request");
    const { HttpError } = await import("@/server/http/response");
    const error = await readJson(req, schema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    const res = (error as InstanceType<typeof HttpError>).response;
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Invalid request." });
  });

  it("refuses a body over the cap, declared or streamed", async () => {
    const { readJson } = await import("@/server/http/request");
    const big = JSON.stringify({ email: "a@b.in", pad: "x".repeat(2000) });
    await expect(readJson(post(big), z.object({}).loose(), 1000)).rejects.toMatchObject({ name: "HttpError" });
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new TextEncoder().encode(big));
        c.close();
      },
    });
    const streamed = new Request(`${ORIGIN}/api/x`, { method: "POST", body: stream, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
    await expect(readJson(streamed, z.object({}).loose(), 1000)).rejects.toMatchObject({ name: "HttpError" });
  });
});

describe("assertSameOrigin", () => {
  it.each([
    ["same Origin", { origin: ORIGIN }, true],
    ["no Origin, Sec-Fetch-Site same-origin", { "sec-fetch-site": "same-origin" }, true],
    ["other Origin", { origin: "https://evil.example" }, false],
    ["Origin null", { origin: "null", "sec-fetch-site": "same-origin" }, false],
    ["no Origin, cross-site", { "sec-fetch-site": "cross-site" }, false],
    ["no Origin, no fetch metadata", {}, false],
  ])("POST with %s → %s", async (_label, headers, ok) => {
    const { isSameOrigin, assertSameOrigin } = await import("@/server/http/origin");
    const req = post("{}", headers as Record<string, string>);
    expect(isSameOrigin(req)).toBe(ok);
    if (!ok) expect(() => assertSameOrigin(req)).toThrow();
  });

  it("lets safe methods through", async () => {
    const { isSameOrigin } = await import("@/server/http/origin");
    expect(isSameOrigin(new Request(`${ORIGIN}/x`, { headers: { origin: "https://evil.example" } }))).toBe(true);
  });
});

describe("clientIp", () => {
  it("uses X-Real-IP behind the proxy, normalized, and never X-Forwarded-For", async () => {
    const { clientIp } = await import("@/server/http/ip");
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-real-ip": "::ffff:203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.9" }))).toBe("direct");
    expect(clientIp(new Headers({ "x-real-ip": "127.1" }))).toBe("direct");
    expect(clientIp(new Headers({ "x-real-ip": "not an ip" }))).toBe("direct");
  });

  it("keys IPv6 clients on their /64, so rotating addresses inside it gives no new bucket", async () => {
    const { clientIp } = await import("@/server/http/ip");
    const key = (ip: string) => clientIp(new Headers({ "x-real-ip": ip }));
    expect(key("2001:db8::1")).toBe("2001:db8::/64");
    // Every address of one /64, in any spelling, is the same client.
    for (const ip of ["2001:db8:0:0:ffff:ffff:ffff:ffff", "2001:DB8::abcd:1234", "2001:0db8:0000:0000:0001:0002:0003:0004"]) {
      expect(key(ip)).toBe("2001:db8::/64");
    }
    expect(key("2405:201:abcd:1234:5a1b:2c3d:4e5f:6071")).toBe("2405:201:abcd:1234::/64");
    expect(key("2405:201:abcd:1234::9")).toBe("2405:201:abcd:1234::/64");
    // The next /64 is another client.
    expect(key("2405:201:abcd:1235::9")).toBe("2405:201:abcd:1235::/64");
    // IPv4 stays per address, also when it arrives IPv4-mapped.
    expect(key("203.0.113.9")).not.toBe(key("203.0.113.10"));
    expect(key("::ffff:203.0.113.10")).toBe("203.0.113.10");
  });

  it("trusts no header without TRUST_PROXY", async () => {
    vi.resetModules();
    process.env.TRUST_PROXY = "0";
    const { clientIp } = await import("@/server/http/ip");
    expect(clientIp(new Headers({ "x-real-ip": "203.0.113.9" }))).toBe("direct");
    process.env.TRUST_PROXY = "1";
    vi.resetModules();
  });
});

describe("page marker (src/server/scan/unknown-slugs.ts)", () => {
  const value = (line: string) => /^dtt_pg=([^;]+);/.exec(line)![1]!;

  it("is valid for its slug and network until it expires, and for nothing else", async () => {
    const { hasPageMarker, pageMarkers } = await import("@/server/scan/unknown-slugs");
    const now = Date.now();
    const lines = pageMarkers("mehra-sweets", "203.0.113.9", now);
    expect(lines.map((l) => /Path=([^;]+)/.exec(l)?.[1])).toEqual(["/p/mehra-sweets", "/go/mehra-sweets", "/api/alerts/mehra-sweets", "/api/reviews/mehra-sweets"]);
    for (const line of lines) expect(line).toMatch(/^dtt_pg=\d+-[A-Za-z0-9_-]{43}; Path=[^;]+; Max-Age=3600; SameSite=Lax; HttpOnly$/);
    const marker = value(lines[0]!);
    expect(hasPageMarker(marker, "mehra-sweets", "203.0.113.9", now)).toBe(true);
    expect(hasPageMarker(marker, "mehra-sweets", "203.0.113.9", now + 3599_000)).toBe(true);
    expect(hasPageMarker(marker, "mehra-sweets", "203.0.113.9", now + 3601_000)).toBe(false);
    expect(hasPageMarker(marker, "mehra-sweets-2", "203.0.113.9", now)).toBe(false);
    expect(hasPageMarker(marker, "mehra-sweets", "203.0.113.10", now)).toBe(false);
    expect(hasPageMarker(marker, "mehra-sweets", "2001:db8::/64", now)).toBe(false);
    // A longer expiry with the old signature, a forged signature, or nothing at all.
    const [, expires, mac] = /^(\d+)-(.+)$/.exec(marker)!;
    expect(hasPageMarker(`${Number(expires) + 86400}-${mac}`, "mehra-sweets", "203.0.113.9", now)).toBe(false);
    expect(hasPageMarker(`${expires}-${"A".repeat(43)}`, "mehra-sweets", "203.0.113.9", now)).toBe(false);
    for (const bad of [null, undefined, "", "x", `${expires}-${mac}x`]) expect(hasPageMarker(bad, "mehra-sweets", "203.0.113.9", now)).toBe(false);
  });

  it("refuses a slug that could change the cookie's attributes", async () => {
    const { pageMarkers } = await import("@/server/scan/unknown-slugs");
    for (const slug of ["a; Domain=evil.example", "A", "a/b", "", "x".repeat(61)]) expect(() => pageMarkers(slug, "203.0.113.9")).toThrow();
  });
});

describe("responses", () => {
  it("tooMany sets 429, Retry-After and a plain message", async () => {
    const { tooMany } = await import("@/server/http/response");
    const res = tooMany(12.2);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("13");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ error: "Too many attempts. Please wait a moment and try again.", retryAfter: 13 });
  });

  it("route() hides unexpected errors behind a generic 500", async () => {
    const { route, fail } = await import("@/server/http/response");
    const boom = route(async () => {
      throw new Error("secret detail rahul@shop.in");
    });
    const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const res = await boom(new Request(`${ORIGIN}/x`), undefined);
    const logged = write.mock.calls.map((c) => String(c[0])).join("");
    write.mockRestore();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret");
    expect(logged).not.toContain("rahul@shop.in");
    const notFound = route(async () => {
      throw fail.notFound();
    });
    expect((await notFound(new Request(`${ORIGIN}/x`), undefined)).status).toBe(404);
  });
});

describe("limits", () => {
  it("holds the section 9 numbers", async () => {
    const { LIMITS } = await import("@/server/limits");
    // FEAT-0: no card code, so no card-code limits; the sign-up limits and owner approval stay.
    expect("cardCode" in LIMITS).toBe(false);
    expect(LIMITS.printFile.perOwnerHour).toEqual({ points: 30, duration: 3600 });
    expect(LIMITS.signup).toMatchObject({ perCard: 3, waitingPerCard: 1 });
    expect(LIMITS.signup.perIpHour.points).toBe(5);
    expect(LIMITS.signup.perIpDay.points).toBe(20);
    expect(LIMITS.signup.perEmailDay.points).toBe(3);
    expect(LIMITS.signup.globalPerHour.points).toBe(100);
    expect(LIMITS.approvalCode).toMatchObject({ tries: 5, lifetimeSeconds: 7 * 86400, resendEverySeconds: 60 });
    expect(LIMITS.approvalCode.verifyPerIpHour.points).toBe(10);
    expect(LIMITS.approvalCode.resendPerDay.points).toBe(5);
    expect(LIMITS.signIn.perEmail).toEqual({ points: 5, duration: 900 });
    expect(LIMITS.signIn).toMatchObject({ lockSeconds: 900, turnstileAfter: 3 });
    expect(LIMITS.signIn.perIpHour.points).toBe(20);
    expect(LIMITS.signIn.globalWrongPerHour.points).toBe(500);
    expect(LIMITS.password.forgotPerEmailHour.points).toBe(3);
    expect(LIMITS.password.forgotPerIpHour.points).toBe(10);
    expect(LIMITS.password.resetTriesPerToken.points).toBe(5);
    expect(LIMITS.password.resetLinkSeconds).toBe(3600);
    expect(LIMITS.ownerLogin.failuresPerIp).toEqual({ points: 5, duration: 900 });
    expect(LIMITS.ownerLogin.failuresPerAccount).toEqual({ points: 10, duration: 3600 });
    expect(LIMITS.ownerLogin.lockSeconds).toBe(3600);
    expect(LIMITS.ownerLogin.stepUpPerIp).toEqual({ points: 5, duration: 900 });
    expect(LIMITS.ownerLogin.stepUpPerAccount).toEqual({ points: 10, duration: 3600 });
    expect(LIMITS.scan.unknownIdsSoft).toEqual({ points: 20, duration: 600 });
    expect(LIMITS.profileSavePerMinute.points).toBe(60);
    expect(LIMITS.imageUpload.perHour.points).toBe(20);
    expect(LIMITS.imageUpload.totalBytes).toBe(50 * 1024 * 1024);
    expect(LIMITS.aiBuilderPerDay.points).toBe(10);
    expect(LIMITS.gaadiHatao.perQrAndIp).toEqual({ points: 3, duration: 600 });
    expect(LIMITS.gaadiHatao.perQrDay.points).toBe(30);
    expect(LIMITS.eventsPerIpHour.points).toBe(300);
  });
});
