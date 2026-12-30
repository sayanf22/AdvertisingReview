import type { Metadata } from "next";
import { brand } from "@/lib/brand";

/**
 * Search and share metadata for the public pages (Google Search Central: title links, snippets,
 * canonical URLs, site names; Open Graph for link previews). Private pages (dashboard, console, set-up,
 * sign-in) don't use this: src/proxy.ts sends them with X-Robots-Tag: noindex.
 */

/**
 * Used for "/" (meta description, Open Graph, Organization), the manifest and as the fallback
 * description of every page. It names the old spelling once, in plain words, so a search for
 * "Designtotap" or "design to tap" finds text that ties it to this site (alternateName only labels
 * the result).
 */
export const SITE_DESCRIPTION =
  'Desintotap (formerly Designtotap, from "design to tap") makes printed QR and NFC cards that open your own page on desintotap.in: a menu, profile, business or Gaadi Hatao car page.';

/**
 * Other ways people write the name (the brand was spelled Designtotap before it was renamed to match
 * the domain), as alternateName in the home page's structured data, as Google's site-name guide
 * suggests; never as hidden text. The lowercase domain comes last, as the fallback site name.
 */
export const ALTERNATE_NAMES = ["Desin to tap", "Designtotap", "Design to tap", brand.domain];

/** The generated share image (src/app/opengraph-image.tsx). Pages that set openGraph list it again. */
export const SHARE_IMAGE = {
  url: "/opengraph-image",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: `${brand.name}: QR and NFC cards that open your business page`,
};

/**
 * Title, description, canonical URL and Open Graph for one public page. og:title and the Twitter card
 * are filled in by Next.js from the page title and description (metadata merging).
 */
export function pageMetadata({ title, description, path }: { title?: Metadata["title"]; description: string; path: string }): Metadata {
  return {
    ...(title === undefined ? {} : { title }),
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: brand.name, locale: "en_IN", url: path, description, images: [SHARE_IMAGE] },
  };
}

/** Search Console and Bing Webmaster tokens, read at request time (no rebuild needed to add one). */
export function verificationMetadata(env: Record<string, string | undefined> = process.env): Metadata["verification"] {
  const token = (v: string | undefined) => (v && /^[A-Za-z0-9_-]{8,128}$/.test(v.trim()) ? v.trim() : undefined);
  const google = token(env.GOOGLE_SITE_VERIFICATION);
  const bing = token(env.BING_SITE_VERIFICATION);
  if (!google && !bing) return undefined;
  return { ...(google ? { google } : {}), ...(bing ? { other: { "msvalidate.01": bing } } : {}) };
}

/** Organization and WebSite for the home page (Google: site names, Organization structured data). */
export function homeStructuredData() {
  const home = `${brand.url}/`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${home}#organization`,
        name: brand.name,
        alternateName: ALTERNATE_NAMES,
        url: home,
        logo: `${brand.url}/apple-icon.png`,
        description: SITE_DESCRIPTION,
      },
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        name: brand.name,
        alternateName: ALTERNATE_NAMES,
        url: home,
        inLanguage: "en-IN",
        publisher: { "@id": `${home}#organization` },
      },
    ],
  };
}
