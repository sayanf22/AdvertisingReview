import steps from "./customer.json";
import type { GuideStep } from "./types";

/** "How to set up your card", for buyers. Recorded by `npm run guide:capture`. */
export const customerGuide: GuideStep[] = steps as GuideStep[];