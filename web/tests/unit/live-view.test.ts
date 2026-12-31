import { describe, expect, it } from "vitest";
import { liveView } from "@/lib/live-view";
import { newPage } from "@/lib/profiles";

describe("what a new or half-filled page shows visitors", () => {
  it("a new page carries no sample text, photos, dishes or number plate", () => {
    const shop = newPage("business", "Mehra Sweets");
    expect(shop).toMatchObject({ category: "", tagline: "", about: "", gallery: [] });
    expect(newPage("menu", "Mehra Sweets", "dishes").menu).toEqual([{ id: "c1", title: "Dishes", items: [] }]);
    expect(newPage("vehicle").vehicle).toMatchObject({ plate: "", model: "" });
  });

  it("hides buttons without a link, photo placeholders and the empty menu", () => {
    const menu = newPage("menu", "Mehra Sweets");
    const live = liveView({ ...menu, links: [{ id: "a", kind: "website", label: "Real", url: "shop.example" }, { id: "b", kind: "phone", label: "Empty", url: "" }] });
    expect(live.links.map((l) => l.label)).toEqual(["Real"]);
    expect(live.sections?.menu?.hidden).toBe(true);
    expect(live.sections?.gallery?.hidden).toBe(true);
  });

  it("star rating: keeps the block on Business and QR Menu pages that turned it on, without the Google link", () => {
    const reviews = { enabled: true, googleUrl: "https://g.page/r/CabcXYZ/review" };
    for (const kind of ["business", "menu"] as const) {
      const live = liveView({ ...newPage(kind, "Mehra Sweets"), reviews });
      expect(live.reviews, kind).toEqual({ enabled: true, googleUrl: "" });
      expect(JSON.stringify(live), kind).not.toContain("g.page");
    }
  });

  it("star rating: drops the block on Personal and Gaadi Hatao pages and when it is off", () => {
    const on = { enabled: true, googleUrl: "https://g.page/r/CabcXYZ/review" };
    for (const kind of ["personal", "vehicle"] as const) {
      expect(liveView({ ...newPage(kind, "Mehra Sweets"), reviews: on }), kind).not.toHaveProperty("reviews");
    }
    const off = liveView({ ...newPage("business", "Mehra Sweets"), reviews: { ...on, enabled: false } });
    expect(off).not.toHaveProperty("reviews");
    expect(JSON.stringify(off)).not.toContain("g.page");
    expect(liveView(newPage("menu", "Mehra Sweets"))).not.toHaveProperty("reviews");
  });

  it("keeps a menu that has photos", () => {
    const menu = newPage("menu", "Mehra Sweets");
    const live = liveView({ ...menu, menuPages: [{ id: "p1", label: "Mains", src: "/media/x.webp" }] });
    expect(live.menuPages).toHaveLength(1);
    expect(live.sections?.menu?.hidden).toBeFalsy();
  });
});