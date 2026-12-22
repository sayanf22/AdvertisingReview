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
  /** Resized data URL (demo) or uploaded file URL (backend). */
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

export type SectionId = "header" | "about" | "links" | "gallery" | "menu" | "vehicle";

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
};

/**
 * QR lifecycle (see docs/qr-claim-implementation-plan.md section 2).
 * Only `sold` codes can be claimed. `active` codes are bound to one account forever.
 */
export type CodeStatus = "in_stock" | "sold" | "claim_pending" | "approved" | "active" | "held" | "retired";

export type QrCode = {
  id: string;
  batchId: string;
  status: CodeStatus;
  /**
   * The unique card code printed on the back of the card (under a scratch-off panel).
   * DEMO ONLY in plain text. Production: only HMAC(pepper, code) is stored; the plain code exists
   * only in the one-time print file.
   */
  cardCode: string;
  businessSlug?: string;
};

export type Batch = {
  id: string;
  name: string;
  count: number;
  createdAt: string;
};

export type AccountStatus = "approved" | "pending" | "suspended" | "rejected";

export type Account = {
  email: string;
  ownerName: string;
  businessName: string;
  phone?: string;
  businessSlug?: string;
  qrId?: string;
  /** Chosen on first sign-in. Missing = onboarding not done yet. */
  kind?: ProfileKind;
  status: AccountStatus;
  /** The card this sign-up came from. It becomes `qrId` (permanent) when the approval code is entered. */
  claimQrId?: string;
  /**
   * 6-digit approval code emailed when the owner approves. Asked for after the first sign-in; until it
   * is entered the dashboard stays closed. DEMO ONLY in plain text. Production: HMAC, 7 days, 5 tries, single use.
   */
  activation?: { code: string; expiresAt: string; tries: number; sentAt: string };
  /** Chosen on the sign-up screen. Never a plain password (see lib/password.ts). */
  password?: import("./password").PasswordHash;
  /** Password reset: only the SHA-256 of the emailed token is kept. 1 hour, single use. */
  reset?: { tokenHash: string; expiresAt: string };
  /** Bumped on password change/reset and suspend: every older session stops working. */
  sessionVersion?: number;
  activatedAt?: string;
  /** "owner" = seeded demo account, "request" = signed up from a card */
  source: "owner" | "request";
  createdAt: string;
};
