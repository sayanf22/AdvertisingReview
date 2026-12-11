/** Single place for the platform's name, domain and private routes. */
export const brand = {
  name: "AdvertisingReview",
  /** Used for links and QR URLs only. The visible brand is `name`. */
  domain: "advertisingreview.in",
  url: "https://advertisingreview.in",
} as const;

/**
 * Owner (super admin) console. Not linked anywhere on the public site.
 * The path is not a security control on its own: every console route is also
 * gated by the owner session (see src/proxy.ts and docs/security-and-backend-flow.md).
 */
export const OWNER_BASE = "/ar-hq";

/** Signed-in users are sent to their dashboard from "/". This URL always shows the public site. */
export const PUBLIC_HOME = "/home";

export const USER_COOKIE = "ar_user_demo";
export const OWNER_COOKIE = "ar_owner_demo";
