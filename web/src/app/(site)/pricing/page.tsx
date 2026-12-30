import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { PricingContent, pricingIntro } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Pricing",
  description:
    LEGAL.pricing.mode === "quote"
      ? `How ${brand.name} QR and NFC cards and pages are priced: quoted for your requirements before you order.`
      : `What a ${brand.name} QR and NFC card and its page cost, what the price includes and how to pay.`,
  path: "/pricing",
});

/** Pricing: the plans or the quote, the total price with taxes, billing and how to pay, from src/lib/legal.ts. */
export default function PricingPage() {
  return (
    <LegalPage eyebrow="Pricing" title="Pricing" intro={pricingIntro(LEGAL)}>
      <PricingContent legal={LEGAL} />
    </LegalPage>
  );
}
