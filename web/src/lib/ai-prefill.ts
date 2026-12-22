import type { LinkKind, Profile } from "./types";

/**
 * The deterministic AI pre-fill (no network): used by the landing page demo, and by the server as the
 * answer of POST /api/me/ai-prefill when DeepSeek is not configured or fails (plan.md D27).
 * Shared by the browser and the server, so it imports nothing client-only.
 */

type InputMode = "url" | "tel" | "text";
export const aiSources: { kind: LinkKind; label: string; placeholder: string; inputMode: InputMode }[] = [
  { kind: "website", label: "Website", placeholder: "yourshop.in", inputMode: "url" },
  { kind: "instagram", label: "Instagram", placeholder: "@yourshop", inputMode: "text" },
  { kind: "whatsapp", label: "WhatsApp", placeholder: "98765 43210", inputMode: "tel" },
  { kind: "maps", label: "Google Maps", placeholder: "Paste the Maps link", inputMode: "url" },
];

export type AiValues = Partial<Record<LinkKind, string>>;

/** Same rule as `initialsOf` in src/lib/draft.ts. */
function initialsOf(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

export function prefill(base: Profile, v: AiValues, businessName: string): Profile {
  const name = businessName || base.name || "Your business";
  const links = aiSources
    .filter((s) => v[s.kind]?.trim())
    .map((s, i) => ({
      id: `ai${i}`,
      kind: s.kind,
      label: s.kind === "whatsapp" ? "Chat on WhatsApp" : s.kind === "maps" ? "Directions" : s.label,
      url: v[s.kind]!.trim(),
    }));
  const parts = [
    v.maps?.trim() && "find us on the map",
    (v.instagram?.trim() || v.website?.trim()) && "follow us online",
    v.whatsapp?.trim() && "message us on WhatsApp",
  ].filter(Boolean);
  return {
    ...base,
    name,
    initials: initialsOf(name),
    category: base.category || "Local business",
    tagline: base.tagline || "Visit, call or message us.",
    about: `${name}. ${parts.join(", ").replace(/^./, (c) => c.toUpperCase())}.`,
    links: links.length ? links : base.links,
  };
}
