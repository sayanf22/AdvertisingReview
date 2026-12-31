import type { NextConfig } from "next";

/** Baseline security headers for every response. Pages get their nonce-based CSP from src/proxy.ts. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

/**
 * API answers are JSON or file downloads, never pages, and src/proxy.ts does not run for them. This
 * policy lets nothing in them load, run or be framed (OWASP ASVS 5.0 3.4.3 and 3.4.6, OWASP REST
 * Security Cheat Sheet).
 */
const apiHeaders = [{ key: "Content-Security-Policy", value: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }];

const nextConfig: NextConfig = {
  // Cache Components stays off: the Cloudflare adapter (OpenNext) does not fully support it yet,
  // and with it on every page hangs on Workers.
  poweredByHeader: false,
  // Nginx compresses (brotli, gzip as the fallback; deploy/nginx/designtotap.conf). Next.js would answer
  // gzip first, and Nginx passes an encoded answer through, so browsers would never get brotli
  // (next/dist/docs/app/api-reference/config/next-config-js/compress.md).
  compress: false,
  images: {
    // No page uses next/image (uploads are resized and re-encoded once, in src/server/media/store.ts).
    // With the optimizer off, /_next/image answers 404, so its image decoders can't be reached:
    // the December 2026 DoS advisories GHSA-8887-pcm3-cj28 and GHSA-7v27-pfr2-q832 and the October 2026
    // SVG RCE (GHSA-2464-fhr4-w9xw) all went through that endpoint.
    unoptimized: true,
  },
  experimental: {
    // Keep the data cache (the /p page data in src/server/next/public-page.ts) in memory only. Next keeps
    // revalidateTag expiries in memory, so entries flushed to .next/cache would be served as fresh again
    // after a restart (an old version, or a suspended page shown as live).
    isrFlushToDisk: false,
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/api/:path*", headers: apiHeaders },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
