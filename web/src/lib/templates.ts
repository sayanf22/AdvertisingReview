import { defaultStyle } from "./style";
import type { LayoutId, Profile, ProfileKind, ProfileStyle } from "./types";

export const pageKinds: { id: ProfileKind; name: string; line: string; hint: string }[] = [
  { id: "menu", name: "QR Menu", line: "View-only menu for restaurants", hint: "Dishes, prices, veg marks" },
  { id: "personal", name: "Personal", line: "Your digital card", hint: "Bio, links, save contact" },
  { id: "business", name: "Business", line: "A page for your shop", hint: "Links, photos, reviews" },
  { id: "vehicle", name: "Gaadi Hatao", line: "Car contact sticker", hint: "Owner ko alert ya call" },
];

export type Preset = {
  id: string;
  kind: ProfileKind;
  name: string;
  line: string;
  layout: LayoutId;
  style: ProfileStyle;
};

const s = (p: Partial<ProfileStyle>): ProfileStyle => ({ ...defaultStyle, ...p });

/** Four premade templates for each page type. */
export const presets: Preset[] = [
  // Business
  { id: "b-classic", kind: "business", name: "Classic", line: "Logo first, links stacked", layout: "centred", style: s({}) },
  { id: "b-grid", kind: "business", name: "Bold grid", line: "Hero card, link tiles", layout: "hero-grid", style: s({ background: "#f4f6fb", accent: "#1d4ed8", radius: 70, buttonStyle: "soft" }) },
  { id: "b-gallery", kind: "business", name: "Gallery", line: "Photos up front", layout: "showcase", style: s({ background: "#faf7f2", accent: "#9a3412", radius: 60, buttonStyle: "soft" }) },
  { id: "b-glow", kind: "business", name: "Glow", line: "Dark with a colour glow", layout: "glow", style: s({ background: "#101012", accent: "#34d399", radius: 80, buttonStyle: "soft" }) },
  // Menu
  { id: "m-classic", kind: "menu", name: "Classic menu", line: "Warm cream, logo on top", layout: "menu-list", style: s({ background: "#fffaf2", accent: "#7c2d12", radius: 50 }) },
  { id: "m-bistro", kind: "menu", name: "Bistro", line: "Dark with gold", layout: "menu-list", style: s({ background: "#101010", accent: "#d4a24c", radius: 40 }) },
  { id: "m-cafe", kind: "menu", name: "Café cards", line: "Colour header, soft green", layout: "menu-cards", style: s({ background: "#f2f6f1", accent: "#166534", radius: 75, buttonStyle: "soft" }) },
  { id: "m-street", kind: "menu", name: "Street food", line: "Bright and bold", layout: "menu-cards", style: s({ background: "#ffffff", accent: "#ea580c", radius: 90, buttonStyle: "soft" }) },
  // Personal
  { id: "p-minimal", kind: "personal", name: "Minimal", line: "White, black and simple", layout: "centred", style: s({ buttonStyle: "outline" }) },
  { id: "p-midnight", kind: "personal", name: "Midnight", line: "Dark with violet", layout: "centred", style: s({ background: "#0c0c12", accent: "#a78bfa", buttonStyle: "soft" }) },
  { id: "p-studio", kind: "personal", name: "Studio", line: "Header card, tiles", layout: "hero-grid", style: s({ background: "#f5f5f4", accent: "#0f766e", radius: 65, buttonStyle: "soft" }) },
  { id: "p-glow", kind: "personal", name: "Glow", line: "Dark with a colour glow", layout: "glow", style: s({ background: "#0f0f14", accent: "#f472b6", radius: 80, buttonStyle: "soft" }) },
  // Gadi Hatao
  { id: "v-sign", kind: "vehicle", name: "Road sign", line: "Yellow and black", layout: "vehicle-sign", style: s({ background: "#facc15", accent: "#0a0a0a", radius: 60, buttonStyle: "solid" }) },
  { id: "v-clean", kind: "vehicle", name: "Clean", line: "White, easy to read", layout: "vehicle-sign", style: s({ background: "#ffffff", accent: "#0a0a0a", radius: 80 }) },
  { id: "v-plate", kind: "vehicle", name: "Number plate", line: "Big plate up top", layout: "vehicle-plate", style: s({ background: "#f3f4f6", accent: "#1d4ed8", radius: 55, buttonStyle: "soft" }) },
  { id: "v-night", kind: "vehicle", name: "Night", line: "Dark with amber", layout: "vehicle-plate", style: s({ background: "#0a0a0a", accent: "#facc15", radius: 55, buttonStyle: "soft" }) },
];

export const presetsFor = (kind: ProfileKind) => presets.filter((p) => p.kind === kind);
export const getPreset = (id?: string) => presets.find((p) => p.id === id);

export function applyPreset(profile: Profile, preset: Preset): Profile {
  return { ...profile, template: preset.layout, preset: preset.id, style: { ...preset.style } };
}

/** Colour palettes shown in the editor. Each sets background and button colour together. */
export const palettes: { name: string; background: string; accent: string }[] = [
  { name: "Ink", background: "#ffffff", accent: "#0a0a0a" },
  { name: "Night", background: "#0a0a0a", accent: "#ffffff" },
  { name: "Emerald night", background: "#101012", accent: "#34d399" },
  { name: "Ocean", background: "#f4f6fb", accent: "#1d4ed8" },
  { name: "Forest", background: "#f2f6f1", accent: "#166534" },
  { name: "Terracotta", background: "#faf7f2", accent: "#9a3412" },
  { name: "Saffron", background: "#ffffff", accent: "#ea580c" },
  { name: "Gold", background: "#101010", accent: "#d4a24c" },
  { name: "Violet", background: "#0c0c12", accent: "#a78bfa" },
  { name: "Teal", background: "#f5f5f4", accent: "#0f766e" },
  { name: "Road sign", background: "#facc15", accent: "#0a0a0a" },
  { name: "Rose", background: "#fff1f2", accent: "#be123c" },
];

/** Which sections each layout shows, in order. */
export const layoutSections: Record<LayoutId, { id: import("./types").SectionId; label: string }[]> = {
  centred: [
    { id: "header", label: "Header" },
    { id: "about", label: "About" },
    { id: "links", label: "Buttons" },
    { id: "reviews", label: "Star rating" },
  ],
  "hero-grid": [
    { id: "header", label: "Header" },
    { id: "links", label: "Buttons" },
    { id: "about", label: "About" },
    { id: "reviews", label: "Star rating" },
  ],
  showcase: [
    { id: "header", label: "Header" },
    { id: "gallery", label: "Photos" },
    { id: "links", label: "Buttons" },
    { id: "about", label: "About" },
    { id: "reviews", label: "Star rating" },
  ],
  glow: [
    { id: "header", label: "Header" },
    { id: "links", label: "Buttons" },
    { id: "about", label: "About" },
    { id: "reviews", label: "Star rating" },
  ],
  "menu-list": [
    { id: "header", label: "Header" },
    { id: "menu", label: "Menu" },
    { id: "about", label: "About" },
    { id: "links", label: "Buttons" },
    { id: "reviews", label: "Star rating" },
  ],
  "menu-cards": [
    { id: "header", label: "Header" },
    { id: "menu", label: "Menu" },
    { id: "about", label: "About" },
    { id: "links", label: "Buttons" },
    { id: "reviews", label: "Star rating" },
  ],
  "vehicle-sign": [
    { id: "header", label: "Header" },
    { id: "vehicle", label: "Alerts" },
    { id: "links", label: "Buttons" },
    { id: "about", label: "Note" },
  ],
  "vehicle-plate": [
    { id: "header", label: "Number plate" },
    { id: "vehicle", label: "Alerts" },
    { id: "links", label: "Buttons" },
    { id: "about", label: "Note" },
  ],
};
