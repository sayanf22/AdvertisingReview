import { linkHref } from "./link-href";
import type { Profile } from "./types";

/**
 * What visitors see of a published page: only buttons that go somewhere, only real photos, only dishes
 * that exist. Empty buttons, photo placeholders and the example menu stay in the editor.
 */
export function liveView(profile: Profile): Profile {
  const gallery = profile.gallery.filter((g) => g.src);
  const menuPages = profile.menuPages?.filter((p) => p.src);
  const menu = profile.menu?.filter((c) => c.items.length > 0);
  const emptyMenu = profile.kind === "menu" && !(profile.menuMode === "dishes" ? menu?.length : menuPages?.length);
  // The star rating block shows only on Business and QR Menu pages that turned it on. The Google link
  // never goes into the page HTML: the rating endpoint hands it out after a 4-5 star rating.
  const rated = (profile.kind === "business" || profile.kind === "menu") && profile.reviews?.enabled === true;
  const { reviews: _reviews, ...rest } = profile;
  void _reviews;
  return {
    ...rest,
    ...(rated ? { reviews: { enabled: true, googleUrl: "" } } : {}),
    links: profile.links.filter((l) => linkHref(l) !== "#"),
    gallery,
    menuPages,
    menu,
    sections: {
      ...profile.sections,
      ...(gallery.length ? {} : { gallery: { ...profile.sections?.gallery, hidden: true } }),
      ...(emptyMenu ? { menu: { ...profile.sections?.menu, hidden: true } } : {}),
    },
  };
}
