/** The four page types a user picks on first sign-in. */
export type ProfileKind = "menu" | "personal" | "business" | "vehicle";

export type LayoutId =
  | "centred"
  | "hero-grid"
  | "showcase"
  | "glow"
  | "menu-list"
  | "menu-cards"
  | "vehicle-sign"
  | "vehicle-plate";

export type LinkKind =
  | "whatsapp"
  | "instagram"
  | "website"
  | "maps"
  | "phone"
  | "email"
  | "reviews"
  | "link";

export type ProfileLink = {
  id: string;
  kind: LinkKind;
  label: string;
  url: string;
};

export type ButtonStyle = "outline" | "soft" | "solid";

/** Everything a user can customise on their page. Sliders are 0 to 100. */
export type ProfileStyle = {
  /* background */
  bgType: "solid" | "gradient" | "image";
  background: string;
  gradientTo: string;
  gradientAngle: number;
  /** Uploaded image: `/media/{uuid}.webp` (POST /api/me/media). */
  bgImage?: string;
  /** How much of the background colour sits over the image, 0 to 80. */
  overlay: number;
  /* text */
  /** Undefined = pick black or white automatically. */
  textColor?: string;
  headingSize: number;
  /* logo */
  avatarShape: "circle" | "rounded" | "square";
  avatarSize: number;
  /* buttons */
  accent: string;
  buttonSize: number;
  radius: number;
  buttonStyle: ButtonStyle;
  buttonBorder: number;
  buttonShadow: "none" | "soft" | "lifted";
  buttonAlign: "left" | "center";
  showIcons: boolean;
  /* layout */
  spacing: number;
  animate: boolean;
};

export type SectionId = "header" | "about" | "links" | "gallery" | "menu" | "vehicle" | "reviews";

/** Per-section settings, edited by tapping a section in the preview. */
export type SectionSettings = {
  hidden?: boolean;
  align?: "left" | "center";
  tone?: "plain" | "card" | "accent";
  columns?: 1 | 2;
};

export type GalleryItem = { id: string; label: string; src?: string };

export type MenuMode = "pages" | "dishes";
export type MenuItem = { id: string; name: string; price?: string; desc?: string; veg?: boolean; img?: string };
export type MenuCategory = { id: string; title: string; items: MenuItem[] };

export type VehicleInfo = {
  plate: string;
  model: string;
  /** Preset alerts a passer-by can send to the owner. */
  messages: string[];
  /** The car owner's name, shown on the page (prefilled from the account at onboarding). */
  owner?: string;
  /** The car owner's number, shown on the page with a "Call driver" button (prefilled from the account). */
  phone?: string;
};

/**
 * Star rating block (Business and QR Menu pages). 4-5 stars send the visitor to `googleUrl` (only links
 * that pass `googleReviewUrlAllowed` in src/lib/google-review.ts; empty = no link, a thank-you instead).
 */
export type ReviewSettings = {
  enabled: boolean;
  googleUrl: string;
};

export type Profile = {
  kind: ProfileKind;
  slug: string;
  name: string;
  /** Category, role, cuisine or car model, depending on the page type. */
  category: string;
  tagline: string;
  about: string;
  initials: string;
  logoUrl?: string;
  template: LayoutId;
  /** Premade template id this page started from. */
  preset?: string;
  style: ProfileStyle;
  links: ProfileLink[];
  gallery: GalleryItem[];
  sections: Partial<Record<SectionId, SectionSettings>>;
  /**
   * QR Menu only. "pages" (default): photos of the printed menu, added one by one.
   * "dishes": dish names with photos (price and description optional).
   */
  menuMode?: MenuMode;
  menuPages?: GalleryItem[];
  menu?: MenuCategory[];
  vehicle?: VehicleInfo;
  /** Star rating block; Business and QR Menu only (ignored on other kinds). Missing = off. */
  reviews?: ReviewSettings;
};

/**
 * QR lifecycle (see docs/qr-claim-implementation-plan.md section 2).
 * Only `in_stock` codes can be set up (`sold` is legacy and means the same). `active` codes are bound
 * to one account forever.
 */
export type CodeStatus = "generated" | "in_stock" | "sold" | "claim_pending" | "approved" | "active" | "held" | "suspended" | "retired";

export type AccountStatus = "approved" | "pending" | "suspended" | "rejected";

/**
 * The signed-in user's account as GET /api/me returns it. Card codes, approval codes, passwords and
 * reset tokens never leave the server.
 */
export type Account = {
  email: string;
  ownerName: string;
  businessName: string;
  phone?: string;
  businessSlug?: string;
  /** The card bound to this account (permanent; after a card replacement, the new card). */
  qrId?: string;
  /** Chosen on first sign-in. Missing = onboarding not done yet. */
  kind?: ProfileKind;
  status: AccountStatus;
  activatedAt?: string;
  /** Every account starts from a card. */
  source: "request";
  createdAt: string;
};
