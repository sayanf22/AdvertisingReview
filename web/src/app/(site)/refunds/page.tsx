import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { RefundsContent } from "@/components/site/legal-paid";
import { LEGAL } from "@/lib/legal";

export const metadata: Metadata = { title: "Cancellation and refunds" };

/** Cancellation and refunds, from src/lib/legal.ts and the rules the law sets. */
export default function RefundsPage() {
  return (
    <LegalPage eyebrow="Refunds" title="Cancellation and refunds" intro="How to cancel an order, when you get a refund, and how and when it is paid.">
      <RefundsContent legal={LEGAL} />
    </LegalPage>
  );
}
