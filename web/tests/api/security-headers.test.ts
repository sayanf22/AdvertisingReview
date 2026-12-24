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

  it("the image optimizer is off: /_next/image answers 404", async () => {
    const base = inject("stack").baseUrl;
    for (const url of ["/favicon.ico", "/media/00000000-0000-4000-8000-000000000000.webp", "https://example.com/a.svg"]) {
      const res = await fetch(`${base}/_next/image?url=${encodeURIComponent(url)}&w=64&q=75`);
      expect(res.status, url).toBe(404);
    }
  });
});
