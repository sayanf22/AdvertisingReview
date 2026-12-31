import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { phoneHref } from "@/lib/link-href";
import { CAPS, linkUrlAllowed, mediaIds, parseProfile, PROFILE_MAX_BYTES, profileSchema } from "@/lib/profile-schema";
import { profiles, starterProfile } from "@/lib/profiles";
import { applyPreset, presetsFor } from "@/lib/templates";
import type { Profile, ProfileKind } from "@/lib/types";

/**
 * The sample pages with every image field emptied: samples show demo photos from /demo/, which the
 * server schema refuses on purpose (a saved page may only hold the account's own /media/ uploads).
 */
function withoutMedia(p: Profile): Profile {
  const copy = structuredClone(p);
  delete copy.logoUrl;
  delete copy.style.bgImage;
  copy.gallery = copy.gallery.map((g) => ({ id: g.id, label: g.label }));
  copy.menuPages = copy.menuPages?.map((g) => ({ id: g.id, label: g.label }));
  for (const c of copy.menu ?? []) for (const i of c.items) delete i.img;
  return copy;
}

const base = () => withoutMedia(profiles[0]!);
const media = () => `/media/${randomUUID()}.webp`;

describe("profile schema (D1)", () => {
  it("accepts every sample page in src/lib/profiles.ts", () => {
    for (const sample of profiles) {
      const result = profileSchema.safeParse(withoutMedia(sample));
      expect(result.success, `${sample.slug}: ${result.error?.message}`).toBe(true);
    }
  });

  it("accepts every onboarding draft: each kind, menu mode and preset, with a 60-character business name", () => {
    const business = "M".repeat(60);
    const kinds: ProfileKind[] = ["menu", "personal", "business", "vehicle"];
    for (const kind of kinds) {
      for (const mode of ["pages", "dishes"] as const) {
        for (const preset of presetsFor(kind)) {
          const draft = applyPreset(starterProfile(kind, business, mode), preset);
          expect(parseProfile(JSON.parse(JSON.stringify(draft))), `${kind}/${mode}/${preset.id}`).not.toBeNull();
        }
      }
    }
  });

  it("accepts uploaded image paths in every media field", () => {
    const p = base();
    p.logoUrl = media();
    p.style = { ...p.style, bgType: "image", bgImage: media() };
    p.gallery = [{ id: "g1", label: "Shop", src: media() }];
    p.menuPages = [{ id: "mp1", label: "Page 1", src: media() }];
    p.menu = [{ id: "c1", title: "Dishes", items: [{ id: "i1", name: "Chai", img: media() }] }];
    expect(parseProfile(p)).not.toBeNull();
    expect(mediaIds(p)).toHaveLength(5);
  });

  it("refuses data URLs, outside URLs and malformed media paths", () => {
    for (const src of [
      "data:image/png;base64,iVBORw0KGgo=",
      "https://evil.example/x.webp",
      "/media/../../etc/passwd",
      `/media/${randomUUID().toUpperCase()}.webp`,
      `/media/${randomUUID()}.png`,
      `//evil.example/media/${randomUUID()}.webp`,
    ]) {
      expect(parseProfile({ ...base(), logoUrl: src }), src).toBeNull();
      expect(parseProfile({ ...base(), gallery: [{ id: "g1", label: "x", src }] }), src).toBeNull();
    }
  });

  it("accepts link targets the editor allows today", () => {
    for (const url of ["", "#", "yourshop.in", "@yourshop", "98765 43210", "+91 98765-43210", "wa.me/919876543210", "https://maps.app.goo.gl/x", "http://old.example", "a@b.in", "mailto:a@b.in", "tel:+919876543210", "localhost:3000/x", "shop.example:8443/menu"]) {
      expect(linkUrlAllowed(url), url).toBe(true);
    }
  });

  it("refuses script and other non-web schemes in links", () => {
    for (const url of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "vbscript:msgbox", "file:///etc/passwd", "java\tscript:alert(1)", "https://ok.example/\u0000", "blob:https://x"]) {
      expect(linkUrlAllowed(url), JSON.stringify(url)).toBe(false);
      expect(parseProfile({ ...base(), links: [{ id: "l1", kind: "website", label: "x", url }] }), JSON.stringify(url)).toBeNull();
    }
  });

  it("refuses unknown fields, wrong enums and out-of-range style values", () => {
    expect(parseProfile({ ...base(), html: "<script>" })).toBeNull();
    expect(parseProfile({ ...base(), kind: "shop" })).toBeNull();
    expect(parseProfile({ ...base(), template: "custom" })).toBeNull();
    expect(parseProfile({ ...base(), slug: "Not A Slug" })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, overlay: 81 } })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, buttonBorder: 5 } })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, radius: -1 } })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, accent: "red" } })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, background: "#fff;background:url(x)" } })).toBeNull();
    expect(parseProfile({ ...base(), style: { ...base().style, extra: 1 } })).toBeNull();
    expect(parseProfile({ ...base(), sections: { links: { columns: 3 } } })).toBeNull();
    expect(parseProfile({ ...base(), links: [{ id: "l 1", kind: "website", label: "x", url: "" }] })).toBeNull();
  });

  it("applies the text caps and list limits", () => {
    expect(parseProfile({ ...base(), name: "x".repeat(CAPS.name) })).not.toBeNull();
    expect(parseProfile({ ...base(), name: "x".repeat(CAPS.name + 1) })).toBeNull();
    expect(parseProfile({ ...base(), about: "x".repeat(CAPS.about + 1) })).toBeNull();
    expect(parseProfile({ ...base(), tagline: "a\u0000b" })).toBeNull();
    const links = Array.from({ length: CAPS.links + 1 }, (_, i) => ({ id: `l${i}`, kind: "link" as const, label: "x", url: "" }));
    expect(parseProfile({ ...base(), links })).toBeNull();
    const pages = Array.from({ length: CAPS.menuPages + 1 }, (_, i) => ({ id: `mp${i}`, label: "" }));
    expect(parseProfile({ ...base(), menuPages: pages })).toBeNull();
    const items = Array.from({ length: CAPS.dishesPerCategory + 1 }, (_, i) => ({ id: `i${i}`, name: "Dish" }));
    expect(parseProfile({ ...base(), menu: [{ id: "c1", title: "Mains", items }] })).toBeNull();
    const cats = Array.from({ length: CAPS.categories + 1 }, (_, i) => ({ id: `c${i}`, title: "x", items: [] }));
    expect(parseProfile({ ...base(), menu: cats })).toBeNull();
    expect(parseProfile({ ...base(), menu: [{ id: "c1", title: "x", items: [{ id: "i1", name: "x", price: "₹".repeat(11) }] }] })).toBeNull();
  });

  it("Gaadi Hatao: accepts the owner's name and phone numbers as people type them, refuses anything else", () => {
    const car = (vehicle: Partial<NonNullable<Profile["vehicle"]>>) => {
      const p = structuredClone(profiles.find((s) => s.kind === "vehicle")!);
      p.vehicle = { ...p.vehicle!, ...vehicle };
      return parseProfile(p);
    };
    for (const phone of ["", "+919876543210", "+91 98765 43210", "98765-43210", "(0381) 222 3333", "1234567"]) {
      expect(car({ phone }), phone).not.toBeNull();
    }
    for (const phone of ["javascript:alert(1)", "tel:+919876543210", "call me", "123456", "+1234567890123456", "+91 98765\n43210", "98765 43210 ext 2", "1".repeat(CAPS.phone + 1)]) {
      expect(car({ phone }), JSON.stringify(phone)).toBeNull();
    }
    expect(car({ owner: "x".repeat(CAPS.ownerName) })).not.toBeNull();
    expect(car({ owner: "x".repeat(CAPS.ownerName + 1) })).toBeNull();
    expect(car({ owner: "Asha\u0000" })).toBeNull();
    expect(phoneHref("+91 (98765) 43-210")).toBe("tel:+919876543210");
  });

  it("Gaadi Hatao: a new page starts with the account's name and number, and no separate call button", () => {
    const draft = starterProfile("vehicle", "Mehra Sweets", "pages", { name: "Rakesh Mehra", phone: "+919876543210" });
    expect(draft.vehicle).toMatchObject({ owner: "Rakesh Mehra", phone: "+919876543210" });
    expect(draft.links.map((l) => l.kind)).toEqual(["whatsapp"]);
    expect(parseProfile(JSON.parse(JSON.stringify(draft)))).not.toBeNull();
    expect(starterProfile("vehicle").vehicle).toMatchObject({ owner: "", phone: "" });
    expect(starterProfile("vehicle", "", "pages", { name: "N".repeat(120) }).vehicle!.owner).toHaveLength(CAPS.ownerName);
  });

  it("star rating: accepts the setting with a Google review link or none, refuses attacker links and unknown keys", () => {
    expect(parseProfile({ ...base(), reviews: { enabled: true, googleUrl: "https://g.page/r/CabcXYZ/review" } })).not.toBeNull();
    expect(parseProfile({ ...base(), reviews: { enabled: false, googleUrl: "" } })).not.toBeNull();
    expect(parseProfile(base())).not.toBeNull();
    for (const googleUrl of ["https://evil.example/r", "http://g.page/r/x", "https://g.page.evil.example/r/x", "https://www.google.com/url?q=https://evil.example", "https://evil.example@g.page/r/x", "javascript:alert(1)", `https://g.page/r/${"a".repeat(CAPS.googleUrl)}`]) {
      expect(parseProfile({ ...base(), reviews: { enabled: true, googleUrl } }), googleUrl).toBeNull();
    }
    expect(parseProfile({ ...base(), reviews: { enabled: true, googleUrl: "", redirect: "https://evil.example" } })).toBeNull();
    expect(parseProfile({ ...base(), reviews: { enabled: "yes", googleUrl: "" } })).toBeNull();
    expect(parseProfile({ ...base(), reviews: { enabled: true } })).toBeNull();
  });

  it("allows the full 15 × 60 dish menu and stays under the 512 KB cap", () => {
    const menu = Array.from({ length: CAPS.categories }, (_, c) => ({
      id: `c${c}`,
      title: "x".repeat(CAPS.categoryTitle),
      items: Array.from({ length: CAPS.dishesPerCategory }, (_, i) => ({
        id: `i${c}-${i}`,
        name: "x".repeat(CAPS.dishName),
        price: "x".repeat(CAPS.price),
        desc: "x".repeat(CAPS.dishDesc),
        veg: true,
        img: media(),
      })),
    }));
    const p = { ...base(), kind: "menu" as const, menuMode: "dishes" as const, menu };
    expect(parseProfile(p)).not.toBeNull();
    expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThan(PROFILE_MAX_BYTES);
  });
});
