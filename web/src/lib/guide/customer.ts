import guides from "./public.json";
import type { GuideStep } from "./types";

/**
 * Guides anyone may see (their screenshots are public files in public/guide). Recorded by
 * `npm run guide:capture`.
 */
/** "How to set up your card", for buyers. */
export const customerGuide: GuideStep[] = guides.customer as GuideStep[];
/** "How to sign in" on the owner sign-in page: only sign-in screens, nothing from inside the console. */
export const loginGuide: GuideStep[] = guides.login as GuideStep[];
