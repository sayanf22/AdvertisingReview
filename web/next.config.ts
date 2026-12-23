import type { NextConfig } from "next";

/** Baseline security headers for every response. A nonce-based CSP is added with the backend. */
const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Cache Components stays off: the Cloudflare adapter (OpenNext) does not fully support it yet,
  // and with it on every page hangs on Workers.
  poweredByHeader: false,
  experimental: {
    // Keep the data cache (the /p page data in src/server/next/public-page.ts) in memory only. Next keeps
    // revalidateTag expiries in memory, so entries flushed to .next/cache would be served as fresh again
    // after a restart (an old version, or a suspended page shown as live).
    isrFlushToDisk: false,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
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
