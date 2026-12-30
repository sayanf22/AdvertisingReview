import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { RefundsContent } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Cancellation and refunds",
  description: `How to cancel a ${brand.name} order, when you get a refund, and how and when it is paid.`,
  path: "/refunds",
});

/** Cancellation and refunds, from src/lib/legal.ts and the rules the law sets. */
export default function RefundsPage() {
  return (
    <LegalPage eyebrow="Refunds" title="Cancellation and refunds" intro="How to cancel an order, when you get a refund, and how and when it is paid.">
      <RefundsContent legal={LEGAL} />
    </LegalPage>
  );
}
