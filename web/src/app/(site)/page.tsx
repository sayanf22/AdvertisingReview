import { AiSection } from "@/components/landing/ai-section";
import { CtaSection } from "@/components/landing/cta-section";
import { FeaturesSection } from "@/components/landing/features-section";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { Pillars } from "@/components/landing/pillars";
import { TemplatesSection } from "@/components/landing/templates-section";
import { codeForBusiness, demoCode, qrUrl } from "@/lib/codes";
import { getProfile } from "@/lib/profiles";

export default function HomePage() {
  const hero = getProfile("mehra-sweets")!;
  const heroQr = qrUrl(codeForBusiness(hero.slug)!.id);
  const setupHref = `/q/${demoCode.id}`;

  return (
    <>
      <Hero profile={hero} qrValue={heroQr} setupHref={setupHref} />
      <Pillars />
      <TemplatesSection />
      <HowItWorks profile={hero} qrValue={heroQr} />
      <AiSection />
      <FeaturesSection />
      <CtaSection setupHref={setupHref} qrValue={qrUrl(demoCode.id)} />
    </>
  );
}
