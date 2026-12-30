import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { PricingContent } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Pricing" };

/** Pricing: the plans, the total price with taxes, billing and how to pay, from src/lib/legal.ts. */
export default function PricingPage() {
  return (
    <LegalPage eyebrow="Pricing" title="Pricing" intro={`What a ${brand.name} card and page cost, what the price includes and how to pay.`}>
      <PricingContent legal={LEGAL} />
    </LegalPage>
  );
}
