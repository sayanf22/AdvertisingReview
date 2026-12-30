import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { PricingContent, pricingIntro } from "@/components/site/legal-paid";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Pricing" };

/** Pricing: the plans or the quote, the total price with taxes, billing and how to pay, from src/lib/legal.ts. */
export default function PricingPage() {
  return (
    <LegalPage eyebrow="Pricing" title="Pricing" intro={pricingIntro(LEGAL)}>
      <PricingContent legal={LEGAL} />
    </LegalPage>
  );
}
