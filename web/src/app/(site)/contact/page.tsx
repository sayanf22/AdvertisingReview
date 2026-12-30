import type { Metadata } from "next";
import { LegalPage } from "@/components/site/legal";
import { ContactContent } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Contact us",
  description: `Who runs ${brand.name}, how to reach us, how we handle a complaint and where else you can go.`,
  path: "/contact",
});

/** Contact us: who runs the service, customer care, the grievance officer and where else to complain. */
export default function ContactPage() {
  return (
    <LegalPage eyebrow="Contact" title="Contact us" intro={`Who runs ${brand.name}, how to reach us, how we handle a complaint and where else you can go.`}>
      <ContactContent legal={LEGAL} />
    </LegalPage>
  );
}
