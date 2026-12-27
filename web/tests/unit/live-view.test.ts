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

  it("keeps a menu that has photos", () => {
    const menu = newPage("menu", "Mehra Sweets");
    const live = liveView({ ...menu, menuPages: [{ id: "p1", label: "Mains", src: "/media/x.webp" }] });
    expect(live.menuPages).toHaveLength(1);
    expect(live.sections?.menu?.hidden).toBeFalsy();
  });
});