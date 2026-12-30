import type { Metadata } from "next";
import { Contact, hasContact, LegalPage, LegalSection, Operator, Points, TextLink } from "@/components/site/legal";
import { TermsDisputes, TermsLiability, TermsPurchase } from "@/components/site/legal-paid";
import { brand } from "@/lib/brand";
import { LEGAL } from "@/lib/legal";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Terms of Use",
  description: `The rules for using ${brand.name}: who can use it, how cards and pages work, and what happens when the rules are broken.`,
  path: "/terms",
});

/**
 * Terms of Use. Describes how the product works today (card set-up, owner approval, permanent binding,
 * switching cards off, deletion) and the paid service (what is bought, price, payment, renewal,
 * refunds, delivery, liability, disputes). Business facts come from src/lib/legal.ts and render only
 * when set. Sources and open items: docs/legal-dpdp.md and docs/legal-paid-service.md.
 */
export default function TermsPage() {
  return (
    <LegalPage
      eyebrow="Terms"
      title="Terms of Use"
      intro={`The rules for using ${brand.name}: who can use it, how cards and pages work, and what happens when the rules are broken.`}
    >
      <LegalSection title="About these terms">
        <p>
          These terms apply to {brand.domain}, the {brand.name} cards and the pages they open. By setting up a card you agree to them and to the{" "}
          <TextLink href="/privacy">Privacy Notice</TextLink>.
        </p>
        <Operator />
      </LegalSection>

      <LegalSection title="Who can use it">
        <Points
          items={[
            <>You must be 18 or older.</>,
            <>An account is made only from a {brand.name} card you got from the shop. There is no other way to sign up.</>,
            <>Use your real name, mobile number and email. The owner checks them, and may call you, before approving your request.</>,
            <>Keep your password to yourself. You are responsible for what is done with your account.</>,
          ]}
        />
      </LegalSection>

      <TermsPurchase legal={LEGAL} />

      <LegalSection title="Your card">
        <Points
          items={[
            <>When you enter the approval code, the card is linked to your account for good. It can&apos;t be moved to another account.</>,
            <>Every scan of the card, and every tap of its NFC chip, opens your published page.</>,
            <>If a card is damaged or lost, the shop can give you a new card for the same page and switch the old one off.</>,
            <>The owner can switch a card off, or switch it back on. The cards of an erased account never open a page again.</>,
          ]}
        />
      </LegalSection>

      <LegalSection title="Your page">
        <p>
          You decide what your page shows, and you are responsible for it. Only publish what is true and what you have the right to use: names, photos, logos, prices and
          links. What you publish is public. A Gaadi Hatao page shows your name and mobile number so people can call you about your car.
        </p>
      </LegalSection>

      <LegalSection title="What you must not do">
        <Points
          items={[
            <>Publish anything unlawful, misleading, hateful or that infringes someone else&apos;s rights.</>,
            <>Pretend to be another person or business.</>,
            <>Link to scams, malware or pages that ask for passwords or payments under false pretences.</>,
            <>Set up, or try to set up, a card that isn&apos;t yours.</>,
            <>Send repeated or abusive alerts from a Gaadi Hatao page.</>,
            <>Try to get around the limits, the robot checks or the security of the service, or copy data from it with automated tools.</>,
          ]}
        />
      </LegalSection>

      <LegalSection title="Switching off and suspension">
        <p>
          The owner may switch off a card, or deactivate an account, if these terms are broken, if the account or card is a security risk, or when the law requires it.
          While an account is deactivated, its page doesn&apos;t open and you can&apos;t sign in.
          {LEGAL.pricing.billing === "recurring" && " What happens when a renewal isn't paid is under Renewal and non-payment above."}
        </p>
      </LegalSection>

      <LegalSection title="Ending your account">
        <p>
          You can ask for your account to be deleted at any time from the Account page of your dashboard. When the owner erases it, your cards stop opening any page for
          good and your data is deleted as the <TextLink href="/privacy">Privacy Notice</TextLink> describes.
        </p>
      </LegalSection>

      <LegalSection title="The service">
        <p>
          We work to keep cards and pages opening at all times, but we can&apos;t promise the service will never be interrupted. We may change or improve features. When
          these terms change, we update the date at the top.
        </p>
      </LegalSection>

      <TermsLiability legal={LEGAL} />

      <TermsDisputes legal={LEGAL} />

      {hasContact() && (
        <LegalSection title="Contact">
          <Contact />
        </LegalSection>
      )}
    </LegalPage>
  );
}
