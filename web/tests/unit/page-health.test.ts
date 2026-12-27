import { describe, expect, it } from "vitest";
import { pageHealth } from "@/lib/page-health";
import { starterProfile } from "@/lib/profiles";
import type { Profile } from "@/lib/types";

/** A page of `kind` with no buttons linked and no photos, then `extra` on top. */
function page(kind: Profile["kind"], extra: Partial<Profile> = {}, menuMode: "pages" | "dishes" = "pages"): Profile {
  const base = starterProfile(kind, "Mehra Sweets", menuMode);
  return { ...base, gallery: base.gallery.map((g) => ({ id: g.id, label: g.label })), ...extra };
}

const link = (url: string, kind: Profile["links"][number]["kind"] = "website") => ({ id: `l-${url}`, kind, label: "Visit", url });

describe("page health", () => {
  it("a new business page has no working buttons and no photos", () => {
    expect(pageHealth(page("business"))).toEqual(["No working buttons", "No photos"]);
  });

  it("a button with a link and one photo make a business page look good", () => {
    const ok = page("business", { links: [link("mehrasweets.in")], logoUrl: "/media/0b9a7f0e-6c55-4c5c-8a64-1d4c35d3f3f1.webp" });
    expect(pageHealth(ok)).toEqual([]);
    expect(pageHealth(page("business", { links: [link("mehrasweets.in")], gallery: [{ id: "g1", label: "Shop", src: "/media/a.webp" }] }))).toEqual([]);
  });

  it("buttons without a link, or with a script link, don't count", () => {
    for (const url of ["", "#", "javascript:alert(1)"]) {
      expect(pageHealth(page("personal", { links: [link(url)], logoUrl: "/media/a.webp" })), url).toEqual(["No working buttons"]);
    }
    expect(pageHealth(page("personal", { links: [link("98765 43210", "phone")], logoUrl: "/media/a.webp" }))).toEqual([]);
  });

  it("a menu page without menu photos shows the example menu", () => {
    expect(pageHealth(page("menu", { links: [link("wa.me/919876543210", "whatsapp")] }))).toEqual(["No photos", "No menu yet"]);
    const withPages = page("menu", { links: [link("wa.me/919876543210", "whatsapp")], menuPages: [{ id: "m1", label: "Page 1", src: "/media/m.webp" }] });
    expect(pageHealth(withPages)).toEqual([]);
  });

  it("a dishes menu needs dishes; a dish photo counts as a photo", () => {
    expect(pageHealth(page("menu", { links: [link("mehra.in")] }, "dishes"))).toEqual(["No photos", "No menu yet"]);
    const dishes = page("menu", { links: [link("mehra.in")], menu: [{ id: "c1", title: "Sweets", items: [{ id: "d1", name: "Kaju katli", img: "/media/d.webp" }] }] }, "dishes");
    expect(pageHealth(dishes)).toEqual([]);
    const noPhoto = page("menu", { links: [link("mehra.in")], menu: [{ id: "c1", title: "Sweets", items: [{ id: "d1", name: "Kaju katli" }] }] }, "dishes");
    expect(pageHealth(noPhoto)).toEqual(["No photos"]);
  });

  it("a Gaadi Hatao page needs no photos, and its owner's number is a working button", () => {
    const car = page("vehicle");
    expect(pageHealth({ ...car, links: [], vehicle: { ...car.vehicle!, phone: "+91 98765 43210" } })).toEqual([]);
    expect(pageHealth({ ...car, links: [], vehicle: { ...car.vehicle!, phone: "" } })).toEqual(["No working buttons"]);
  });
});
