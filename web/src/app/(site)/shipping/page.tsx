import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LegalPage } from "@/components/site/legal";
import { ShippingContent } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { deliveryOffered, LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Shipping and delivery",
  description: `Where ${brand.name} cards are delivered, what delivery costs and how long it takes.`,
  path: "/shipping",
});

/** Shipping and delivery. Exists only when src/lib/legal.ts says cards are delivered; 404 otherwise. */
export default function ShippingPage() {
  if (!deliveryOffered(LEGAL)) notFound();
  return (
    <LegalPage eyebrow="Delivery" title="Shipping and delivery" intro="Where we deliver cards, what delivery costs and how long it takes.">
      <ShippingContent legal={LEGAL} />
    </LegalPage>
  );
}
