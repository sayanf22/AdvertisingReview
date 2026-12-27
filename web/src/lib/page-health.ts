import { linkHref } from "./link-href";
import type { Profile } from "./types";

/**
 * Plain problems of a published page, for the owner's Live pages and shop details. Only what the
 * published page itself shows is checked:
 *
 * - "No working buttons": no button has a link (the page hides buttons without one). A Gaadi Hatao
 *   page with the owner's number has its Call driver button.
 * - "No photos": no logo, photo, menu photo or dish photo (not checked on Gaadi Hatao pages, which
 *   have none).
 * - "No menu yet": a QR Menu page that shows the example menu, because the way it shows the menu
 *   (menu photos or dishes) has nothing in it.
 */
export type PageIssue = "No working buttons" | "No photos" | "No menu yet";

export function pageHealth(profile: Profile): PageIssue[] {
  const issues: PageIssue[] = [];
  const links = profile.links ?? [];
  const working = links.some((l) => linkHref(l) !== "#") || (profile.kind === "vehicle" && !!profile.vehicle?.phone?.trim());
  if (!working) issues.push("No working buttons");

  const menuPhotos = (profile.menuPages ?? []).filter((p) => !!p.src);
  const dishes = (profile.menu ?? []).flatMap((c) => c.items ?? []);
  if (profile.kind !== "vehicle") {
    const photos = !!profile.logoUrl || (profile.gallery ?? []).some((g) => !!g.src) || menuPhotos.length > 0 || dishes.some((d) => !!d.img);
    if (!photos) issues.push("No photos");
  }
  if (profile.kind === "menu") {
    const shown = profile.menuMode === "dishes" ? dishes.length : (profile.menuPages ?? []).length;
    if (shown === 0) issues.push("No menu yet");
  }
  return issues;
}
