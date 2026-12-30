import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

/**
 * The owner console path is deliberately NOT listed here (listing it would reveal it).
 * It is kept out of search by noindex headers set in src/proxy.ts instead.
 *
 * /login and /forgot-password are linked from the footer, so they stay crawlable: Google has to fetch
 * them to see their noindex (a page blocked here can still be listed without a description).
 * Blocked: signed-in areas, card set-up (it counts unknown card IDs), reset links (they hold a token),
 * the API, and /go/ (redirects to the shops' outside links, counted as clicks).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/dashboard", "/setup/", "/reset-password", "/api/", "/go/"] }],
    sitemap: `${brand.url}/sitemap.xml`,
  };
}
