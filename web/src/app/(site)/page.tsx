import type { Metadata } from "next";
import { JsonLd } from "@/components/json-ld";
import { AiSection } from "@/components/landing/ai-section";
import { CtaSection } from "@/components/landing/cta-section";
import { FeaturesSection } from "@/components/landing/features-section";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Pillars } from "@/components/landing/pillars";
import { TemplatesSection } from "@/components/landing/templates-section";
import { brand } from "@/lib/brand";
import { getProfile } from "@/lib/profiles";
import { homeStructuredData, pageMetadata, SITE_DESCRIPTION } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: { absolute: `${brand.name} – NFC & QR business profiles` },
  description: SITE_DESCRIPTION,
  path: "/",
});

export default function HomePage() {
  const hero = getProfile("mehra-sweets")!;
  // The sample page isn't a real card: its QR opens the template gallery, where the samples live.
  const heroQr = `${brand.url}/templates`;
  return (
    <>
      {/* Also on /home, the same page for signed-in visitors (Google: same structured data on duplicates). */}
      <JsonLd data={homeStructuredData()} />
      <Hero profile={hero} qrValue={heroQr} />
      <Pillars />
      <TemplatesSection />
      <HowItWorks profile={hero} qrValue={heroQr} />
      <AiSection />
      <FeaturesSection />
      <CtaSection qrValue={heroQr} />
    </>
  );
}
