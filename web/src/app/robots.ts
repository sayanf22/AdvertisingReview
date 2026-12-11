import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";

/**
 * The owner console path is deliberately NOT listed here (listing it would reveal it).
 * It is kept out of search by noindex headers set in src/proxy.ts instead.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/dashboard", "/login", "/setup/"] }],
    host: brand.url,
  };
}
