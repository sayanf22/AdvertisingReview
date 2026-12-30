/** Single place for the platform's name, domain and private routes. */

const DEFAULT_URL = "https://desintotap.in";

/**
 * The public origin, printed into every QR and NFC link. Comes from NEXT_PUBLIC_APP_URL (inlined at
 * build time, checked against APP_URL by the server config at start).
 */
function publicUrl() {
  try {
    return new URL(process.env.NEXT_PUBLIC_APP_URL || DEFAULT_URL).origin;
  } catch {
    return DEFAULT_URL;
  }
}

const url = publicUrl();

export const brand = {
  /** Matches the domain (desintotap.in). Older and misspelled names live in src/lib/seo.ts (alternateName, and the old name once in SITE_DESCRIPTION). */
  name: "Desintotap",
  /** Used for links and QR URLs only. The visible brand is `name`. */
  domain: new URL(url).host,
  url,
} as const;

/**
 * Owner (super admin) console. Not linked anywhere on the public site.
 * The path is not a security control on its own: every console route and endpoint checks the owner
 * session on the server (src/app/ar-hq/(panel)/layout.tsx, src/server/auth/guard.ts).
 */
export const OWNER_BASE = "/ar-hq";

/** Signed-in users are sent to their dashboard from "/". This URL always shows the public site. */
export const PUBLIC_HOME = "/home";

/**
 * Better Auth's session cookie (prefix `dtt`; `__Secure-` when the site runs on https). src/proxy.ts
 * only checks that one is present to redirect early; the server checks the session itself.
 */
export const SESSION_COOKIES = ["__Secure-dtt.session_token", "dtt.session_token"] as const;
