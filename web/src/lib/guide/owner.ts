import guides from "./owner.json";
import type { GuideStep } from "./types";

/** The console guides. Imported only by console screens, so the public site never ships them. */
export const activateGuide: GuideStep[] = guides.activate as GuideStep[];
export const dashboardGuide: GuideStep[] = guides.dashboard as GuideStep[];