import type { MetadataRoute } from "next";
import { brand } from "@/lib/brand";
import { deliveryOffered, LEGAL, NOTICE_VERSION } from "@/lib/legal";

/**
 * /sitemap.xml: the public site pages only. Not listed: the dashboard, the owner console, set-up,
 * sign-in and reset pages, API routes and the shops' pages (/p/{slug}). Shop pages can still be indexed
 * when someone links to them (deploy/RUNBOOK.md, "Search engines"); listing every slug here would hand
 * out the full list of addresses that the unknown-address limit protects (plan section 8, threat 4a).
 * lastModified is set only where it is known: the legal pages change with NOTICE_VERSION.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const legalDate = new Date(`${NOTICE_VERSION}T00:00:00Z`);
  const page = (path: string, lastModified?: Date): MetadataRoute.Sitemap[number] => ({ url: `${brand.url}${path}`, ...(lastModified ? { lastModified } : {}) });
  return [
    page("/"),
    page("/templates"),
    page("/pricing", legalDate),
    page("/refunds", legalDate),
    ...(deliveryOffered(LEGAL) ? [page("/shipping", legalDate)] : []),
    page("/contact", legalDate),
    page("/terms", legalDate),
    page("/privacy", legalDate),
  ];
}
