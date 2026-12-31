import { z } from "zod";
import { googleReviewUrlAllowed } from "./google-review";
import { phoneAllowed } from "./link-href";
import type { Profile } from "./types";

/**
 * The page a user edits and publishes, validated on the server (plan section 11 "profiles.draft and
 * profiles.published are validated with the same zod schema the frontend uses", sec doc 6b-1, plan.md
 * D1 and D17). Mirrors `Profile` in ./types.ts; the type check at the bottom keeps the two in step.
 *
 * Every text cap is the `maxLength` the editor input uses today (section-editors.tsx, customizer.tsx,
 * ai-builder.tsx), so nothing the UI allows is refused. Two caps are wider than their input because the
 * server itself fills the field: `name` takes the business name at onboarding and in the AI pre-fill
 * (sign-up allows 60 characters, the Name input 50), and the sample Gaadi Hatao alerts in
 * src/lib/profiles.ts are up to 41 characters (the Alert input allows 40).
 *
 * Images are only `/media/{uuid}.webp` paths returned by POST /api/me/media (or empty). Data URLs and
 * outside URLs are refused; the server also checks every id belongs to the user (D17).
 */

export const PROFILE_MAX_BYTES = 512 * 1024;

export const CAPS = {
  name: 60,
  initials: 8,
  category: 40,
  tagline: 60,
  about: 240,
  links: 12,
  linkLabel: 40,
  linkUrl: 300,
  gallery: 8,
  photoLabel: 30,
  menuPages: 12,
  menuPageLabel: 30,
  categories: 15,
  categoryTitle: 30,
  dishesPerCategory: 60,
  dishName: 40,
  price: 10,
  dishDesc: 80,
  plate: 16,
  model: 40,
  alerts: 6,
  alertText: 60,
  /** Sign-up allows a 60-character name, and onboarding copies it here. */
  ownerName: 60,
  phone: 20,
  /** Google review link of the star rating block (src/lib/google-review.ts). */
  googleUrl: 300,
} as const;

const MEDIA = /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
/** The media id inside a `/media/{uuid}.webp` path, or null. */
export function mediaIdOf(path: string | undefined): string | null {
  return path && MEDIA.test(path) ? path.slice(7, 43) : null;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
/** Plain text: no control characters (newlines and tabs are fine in the About text). */
const text = (max: number) => z.string().max(max).refine((v) => !CONTROL.test(v), "control characters");
/** One line: no control characters at all. */
const line = (max: number) => z.string().max(max).refine((v) => !/[\u0000-\u001f\u007f]/.test(v), "control characters");
const itemId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const media = z.union([z.literal(""), z.string().regex(MEDIA)]).optional();
const percent = z.number().min(0).max(100);

/**
 * Link targets as the editor accepts them today: https URLs (with or without the scheme), phone
 * numbers, email addresses, WhatsApp numbers or wa.me links, "#" or empty. `linkHref` in
 * src/lib/link-href.ts decides the output. Refused: control characters and any scheme other than
 * http, https, tel and mailto (javascript:, data:, vbscript:, file: ...). "host:port" is not a scheme.
 */
export function linkUrlAllowed(value: string): boolean {
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  const v = value.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):(.?)/i.exec(v);
  if (!scheme) return true;
  const [, name, next] = scheme;
  if (name!.includes(".") || /\d/.test(next ?? "")) return true;
  return ["http", "https", "tel", "mailto"].includes(name!.toLowerCase());
}

/** Gaadi Hatao owner's number (rules in src/lib/link-href.ts `phoneAllowed`), or empty. */
const phone = z.union([z.literal(""), z.string().max(CAPS.phone).refine(phoneAllowed, "phone")]);

const linkKind = z.enum(["whatsapp", "instagram", "website", "maps", "phone", "email", "reviews", "link"]);

const link = z.strictObject({
  id: itemId,
  kind: linkKind,
  label: line(CAPS.linkLabel),
  url: z.string().max(CAPS.linkUrl).refine(linkUrlAllowed, "link"),
});

const photo = (labelMax: number) => z.strictObject({ id: itemId, label: line(labelMax), src: media });

const section = z.strictObject({
  hidden: z.boolean().optional(),
  align: z.enum(["left", "center"]).optional(),
  tone: z.enum(["plain", "card", "accent"]).optional(),
  columns: z.union([z.literal(1), z.literal(2)]).optional(),
});

const style = z.strictObject({
  bgType: z.enum(["solid", "gradient", "image"]),
  background: hex,
  gradientTo: hex,
  gradientAngle: z.number().min(0).max(360),
  bgImage: media,
  overlay: z.number().min(0).max(80),
  textColor: hex.optional(),
  headingSize: percent,
  avatarShape: z.enum(["circle", "rounded", "square"]),
  avatarSize: percent,
  accent: hex,
  buttonSize: percent,
  radius: percent,
  buttonStyle: z.enum(["outline", "soft", "solid"]),
  buttonBorder: z.number().min(0).max(4),
  buttonShadow: z.enum(["none", "soft", "lifted"]),
  buttonAlign: z.enum(["left", "center"]),
  showIcons: z.boolean(),
  spacing: percent,
  animate: z.boolean(),
});

const dish = z.strictObject({
  id: itemId,
  name: line(CAPS.dishName),
  price: line(CAPS.price).optional(),
  desc: line(CAPS.dishDesc).optional(),
  veg: z.boolean().optional(),
  img: media,
});

const category = z.strictObject({
  id: itemId,
  title: line(CAPS.categoryTitle),
  items: z.array(dish).max(CAPS.dishesPerCategory),
});

export const profileKindSchema = z.enum(["menu", "personal", "business", "vehicle"]);
export const menuModeSchema = z.enum(["pages", "dishes"]);

export const profileSchema = z.strictObject({
  kind: profileKindSchema,
  slug: z.string().regex(/^[a-z0-9-]{1,60}$/),
  name: line(CAPS.name),
  category: line(CAPS.category),
  tagline: line(CAPS.tagline),
  about: text(CAPS.about),
  initials: line(CAPS.initials),
  logoUrl: media,
  template: z.enum(["centred", "hero-grid", "showcase", "glow", "menu-list", "menu-cards", "vehicle-sign", "vehicle-plate"]),
  preset: z
    .string()
    .regex(/^[a-z0-9-]{1,40}$/)
    .optional(),
  style,
  links: z.array(link).max(CAPS.links),
  gallery: z.array(photo(CAPS.photoLabel)).max(CAPS.gallery),
  sections: z.strictObject({
    header: section.optional(),
    about: section.optional(),
    links: section.optional(),
    gallery: section.optional(),
    menu: section.optional(),
    vehicle: section.optional(),
    reviews: section.optional(),
  }),
  menuMode: menuModeSchema.optional(),
  menuPages: z.array(photo(CAPS.menuPageLabel)).max(CAPS.menuPages).optional(),
  menu: z.array(category).max(CAPS.categories).optional(),
  vehicle: z
    .strictObject({
      plate: line(CAPS.plate),
      model: line(CAPS.model),
      messages: z.array(line(CAPS.alertText)).max(CAPS.alerts),
      owner: line(CAPS.ownerName).optional(),
      phone: phone.optional(),
    })
    .optional(),
  /** Star rating block (Business and QR Menu; accepted and ignored on other kinds). */
  reviews: z
    .strictObject({
      enabled: z.boolean(),
      googleUrl: z.union([z.literal(""), z.string().max(CAPS.googleUrl).refine(googleReviewUrlAllowed, "google review link")]),
    })
    .optional(),
});

export type ParsedProfile = z.infer<typeof profileSchema>;

/** Size of a profile as stored (JSON, UTF-8). */
export const profileBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value) ?? "").length;

/** The validated profile, or null when it breaks any rule (shape, caps, media paths, total size). */
export function parseProfile(value: unknown): Profile | null {
  const parsed = profileSchema.safeParse(value);
  if (!parsed.success) return null;
  if (profileBytes(parsed.data) > PROFILE_MAX_BYTES) return null;
  return parsed.data;
}

/** Every media id the profile uses (logo, background, gallery, menu pages, dish photos). */
export function mediaIds(profile: Profile): string[] {
  const paths = [
    profile.logoUrl,
    profile.style.bgImage,
    ...profile.gallery.map((g) => g.src),
    ...(profile.menuPages ?? []).map((p) => p.src),
    ...(profile.menu ?? []).flatMap((c) => c.items.map((i) => i.img)),
  ];
  return [...new Set(paths.map(mediaIdOf).filter((id): id is string => id !== null))];
}

// Compile-time check: what the schema accepts is a Profile, and every Profile field is in the schema.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameShape: Exact<ParsedProfile, Profile> = true;
void sameShape;
