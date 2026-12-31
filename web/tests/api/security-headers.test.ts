import { request } from "node:http";
import { describe, expect, inject, it } from "vitest";
import { Client } from "../support/http";

/**
 * Headers and attack surface from the December 2026 security review: API answers carry a policy that
 * allows nothing (OWASP ASVS 5.0 3.4.3, 3.4.6), pages forbid <base>, and the unused Next.js image
 * optimizer is off, so none of its image decoders can be reached (GHSA-8887-pcm3-cj28,
 * GHSA-7v27-pfr2-q832, GHSA-2464-fhr4-w9xw).
 */
describe("security headers and attack surface", () => {
  it("API answers carry a CSP that lets nothing load, run or be framed", async () => {
    for (const path of ["/api/auth/ok", "/api/me", "/api/owner/me"]) {
      const res = await new Client().get(path);
      const csp = res.headers.get("content-security-policy") ?? "";
      expect(csp, path).toContain("default-src 'none'");
      expect(csp, path).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options"), path).toBe("nosniff");
      expect(res.headers.get("x-frame-options"), path).toBe("DENY");
    }
  });

  it("pages forbid <base> elements", async () => {
    const res = await fetch(`${inject("stack").baseUrl}/login`);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("base-uri 'none'");
    expect(csp).not.toContain("base-uri 'self'");
  });

  it("pages behind Nginx (X-Forwarded-Proto: https) answer without a proxy rewrite", async () => {
    // Regression for 351652d: behind Nginx req.url is https://localhost:3000/…, and a proxy rewrite to that
    // origin answered 500 with x-middleware-rewrite naming the internal upstream.
    for (const [path, status] of [["/ar-hq", 404], ["/ar-hq/users", 404], ["/home", 200], ["/login", 200]] as const) {
      const res = await new Client().get(path, { headers: { "x-forwarded-proto": "https" } });
      expect(res.status, path).toBe(status);
      expect(res.headers.get("x-middleware-rewrite"), path).toBeNull();
    }
  });

  it("pages whose address holds a token (reset and invite links) send no referrer and aren't stored or indexed", async () => {
    for (const path of ["/reset-password", "/ar-hq/reset-password", "/ar-hq/accept-invite"]) {
      const res = await new Client().get(`${path}?token=secret-looking-token`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("referrer-policy"), path).toBe("no-referrer");
      expect(res.headers.get("cache-control"), path).toContain("no-store");
      expect(res.headers.get("x-robots-tag"), path).toContain("noindex");
    }
    // Other pages keep the default policy.
    expect((await new Client().get("/ar-hq/login")).headers.get("referrer-policy")).not.toBe("no-referrer");
  });

  it("the image optimizer is off: /_next/image answers 404", async () => {
    const base = inject("stack").baseUrl;
    for (const url of ["/favicon.ico", "/media/00000000-0000-4000-8000-000000000000.webp", "https://example.com/a.svg"]) {
      const res = await fetch(`${base}/_next/image?url=${encodeURIComponent(url)}&w=64&q=75`);
      expect(res.status, url).toBe(404);
    }
  });
  it("Next.js leaves compression to Nginx, so browsers get brotli", async () => {
    // fetch() would ask for and decode gzip itself; node:http shows the raw answer.
    const encoding = await new Promise<string | undefined>((resolve, reject) => {
      const req = request(`${inject("stack").baseUrl}/`, { headers: { "accept-encoding": "gzip, deflate, br" } }, (res) => {
        res.resume();
        resolve(res.headers["content-encoding"]);
      });
      req.on("error", reject);
      req.end();
    });
    expect(encoding).toBeUndefined();
  });
});
