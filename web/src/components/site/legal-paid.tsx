import { brand } from "@/lib/brand";
import {
  CONSUMER_HELP,
  deliveryOffered,
  formatMoney,
  GRIEVANCE,
  LEGAL,
  quotedPrice,
  shownPlans,
  takesInShop,
  takesOnline,
  validCurrency,
  type LegalFacts,
} from "@/lib/legal";
import { Contact, hasContact, LegalSection, MailLink, OutLink, PhoneLink, Points, presentRows, Rows, TextLink } from "./legal";

/**
 * The paid-service parts of the legal pages: the Pricing, Cancellation and refunds, Shipping and
 * delivery and Contact us pages, and the paid sections of the Terms of Use and the Privacy Notice.
 * Every sentence states a fact from src/lib/legal.ts, or a rule the law sets whatever the facts are
 * (Consumer Protection (E-Commerce) Rules 2020 as amended in 2026; sources in
 * docs/legal-paid-service.md). An empty fact renders nothing: no label, no placeholder, no number.
 */

type Props = { legal?: LegalFacts };

const dayCount = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const known = (n: number | null): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/** An amount in the configured currency, or null when the amount or the currency isn't set. */
function amount(legal: LegalFacts, n: number | null) {
  if (!known(n) || !validCurrency(legal.pricing.currency)) return null;
  return formatMoney(n, legal.pricing.currency);
}

/** "One-time payment", "Every month", "Every year", or nothing. */
function billingLabel(legal: LegalFacts) {
  const { billing, period } = legal.pricing;
  if (billing === "one_time") return "One-time payment";
  if (billing === "recurring" && period) return period === "month" ? "Every month" : "Every year";
  return null;
}

/** "The delivery charge is ₹50 per order." / "Delivery is free." / nothing. */
function deliveryCharge(legal: LegalFacts) {
  if (!deliveryOffered(legal)) return null;
  const { charge } = legal.delivery;
  if (charge === 0) return "Delivery is free.";
  const price = amount(legal, charge);
  return price ? `Delivery costs ${price} per order, on top of the price.` : null;
}

/** The refund rule the law sets for a defective, deficient or late card or service (E-Commerce Rules r. 7(4)). */
function refundRule(legal: LegalFacts) {
  return `you get your money back if the card or the page service is defective or deficient, or isn't what was described or agreed${quotedPrice(legal) ? " in your quote" : ""}${
    deliveryOffered(legal) ? ", or if the card is delivered later than the delivery time we gave you (unless the delay was caused by force majeure)" : ""
  }.`;
}

function PaymentPoints({ legal }: { legal: LegalFacts }) {
  const { shopMethods, gateway } = legal.payment;
  const items: React.ReactNode[] = [];
  if (takesInShop(legal)) items.push(shopMethods.length > 0 ? `In the shop, by ${shopMethods.join(", ")}.` : "In the shop.");
  if (takesOnline(legal)) items.push(gateway ? `Online, through ${gateway}.` : "Online.");
  if (items.length === 0) return null;
  return <Points items={items} />;
}

/* ----------------------------------------------------------------------------------------------- */
/* Pricing                                                                                          */
/* ----------------------------------------------------------------------------------------------- */

/** The Pricing page intro, by pricing mode. */
export function pricingIntro(legal: LegalFacts = LEGAL) {
  return quotedPrice(legal)
    ? `How the price of a ${brand.name} card and page is set, and where you pay.`
    : `What a ${brand.name} card and page cost, what the price includes and how to pay.`;
}

/** Quote mode: the price depends on the customer's requirements and is agreed before the order; no payment in the app. */
function QuoteText() {
  return (
    <>
      <p>The price depends on what you need. There is no fixed price list.</p>
      <p>Before you order, we give you a quote with what you get and the total price, with all taxes included. You order only if you agree to it.</p>
      <p>You don&apos;t pay in the app or on {brand.domain}.</p>
    </>
  );
}

export function PricingContent({ legal = LEGAL }: Props) {
  const plans = shownPlans(legal);
  const label = billingLabel(legal);
  const delivery = deliveryCharge(legal);
  const { pricing, tax } = legal;
  const quote = quotedPrice(legal);

  return (
    <>
      {quote && (
        <LegalSection id="prices" title="Prices">
          <QuoteText />
          {delivery && <p>{delivery}</p>}
        </LegalSection>
      )}

      {plans.length > 0 && (
        <LegalSection id="prices" title="Prices">
          <ul className="grid gap-4 sm:grid-cols-2">
            {plans.map((plan, i) => (
              <li key={i} className="min-w-0 rounded-2xl border border-line p-5">
                <h3 className="text-lg font-extrabold break-words text-ink">{plan.name}</h3>
                <p className="mt-2 text-3xl font-extrabold tracking-tight break-words text-ink">{formatMoney(plan.price, pricing.currency!)}</p>
                {label && <p className="text-sm font-semibold text-slate">{label}</p>}
                <ul className="mt-4 list-disc space-y-1 pl-5 marker:text-slate">
                  {plan.includes.map((line, j) => (
                    <li key={j}>{line}</li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <p>Each price is the total you pay, with all taxes included.</p>
          {delivery && <p>{delivery}</p>}
        </LegalSection>
      )}

      {tax.gstRegistered !== null && (
        <LegalSection title="Tax">
          <p>{tax.gstRegistered ? (quote ? "Quoted prices include GST." : "The prices include GST.") : "We aren't registered for GST, so we don't charge GST."}</p>
          {tax.gstRegistered && tax.gstin && <p>GSTIN: {tax.gstin}</p>}
        </LegalSection>
      )}

      {pricing.billing === "one_time" && (
        <LegalSection title="Billing">
          <p>
            You pay once.
            {pricing.serviceTerm && ` ${pricing.serviceTerm}`}
          </p>
        </LegalSection>
      )}
      {pricing.billing === "recurring" && (
        <LegalSection title="Billing">
          <p>
            {pricing.period && `The price is charged again every ${pricing.period}. `}What happens when a payment isn&apos;t made is in the <TextLink href="/terms#renewal">Terms of Use</TextLink>, and how to stop renewing is on the{" "}
            <TextLink href="/refunds">Cancellation and refunds</TextLink> page.
          </p>
        </LegalSection>
      )}

      {legal.payment.where && (
        <LegalSection title="How to pay">
          <PaymentPoints legal={legal} />
          {takesOnline(legal) && (
            <p>
              How payment details are handled is in the <TextLink href="/privacy#payments">Privacy Notice</TextLink>.
            </p>
          )}
        </LegalSection>
      )}

      <LegalSection title="Before you buy">
        <Points
          items={[
            <>
              Cancelling an order and getting a refund: <TextLink href="/refunds">Cancellation and refunds</TextLink>.
            </>,
            ...(deliveryOffered(legal)
              ? [
                  <>
                    Where and how fast cards are delivered: <TextLink href="/shipping">Shipping and delivery</TextLink>.
                  </>,
                ]
              : []),
            <>
              The rules for using {brand.name}: <TextLink href="/terms">Terms of Use</TextLink>.
            </>,
            <>
              {quote ? "Asking for a quote, questions and complaints" : "Questions and complaints"}: <TextLink href="/contact">Contact us</TextLink>.
            </>,
          ]}
        />
      </LegalSection>
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */
/* Cancellation and refunds                                                                         */
/* ----------------------------------------------------------------------------------------------- */

/** The cancellation charge, or the rule the law sets when it isn't known (E-Commerce Rules r. 4(8)). */
function cancellationCharge(legal: LegalFacts) {
  const { charge } = legal.cancellation;
  if (charge === 0) return "Cancelling costs nothing.";
  const price = amount(legal, charge);
  if (price) return `Cancelling after the purchase is confirmed costs ${price}. If we cancel a confirmed order ourselves, we pay you the same ${price}.`;
  return "If there is a charge for cancelling a confirmed order, we pay you the same amount whenever we cancel a confirmed order ourselves.";
}

export function RefundsContent({ legal = LEGAL }: Props) {
  const { refunds, cancellation, pricing } = legal;
  return (
    <>
      <LegalSection id="cancel" title="Cancelling an order">
        {cancellation.rules.length > 0 && <Points items={cancellation.rules} />}
        <p>{cancellationCharge(legal)}</p>
      </LegalSection>

      {pricing.billing === "recurring" && cancellation.subscription && (
        <LegalSection id="renewal" title="Stopping a renewal">
          <p>{cancellation.subscription}</p>
        </LegalSection>
      )}

      <LegalSection id="refunds" title="Refunds">
        {known(refunds.windowDays) && <p>You can ask for a refund within {dayCount(refunds.windowDays)} of paying.</p>}
        {refunds.conditions.length > 0 && (
          <>
            <p>A refund is given in these cases:</p>
            <Points items={refunds.conditions} />
          </>
        )}
        <p>
          {refunds.conditions.length > 0 || known(refunds.windowDays) ? "Whatever the rules above say, " : "Whatever the case, "}
          {refundRule(legal)}
        </p>
      </LegalSection>

      <LegalSection title="How refunds are paid">
        {refunds.method && <p>{refunds.method}</p>}
        <p>
          {known(refunds.processingDays)
            ? `We pay an accepted refund within ${dayCount(refunds.processingDays)}.`
            : "We pay an accepted refund within a reasonable time, as the Reserve Bank of India's rules and the law require."}
        </p>
      </LegalSection>

      <LegalSection title="How to ask">
        <p>
          Write to us using the details on the <TextLink href="/contact">Contact us</TextLink> page. Give the card ID printed on your card (it starts with AR-) so we can find
          your purchase.
        </p>
      </LegalSection>
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */
/* Shipping and delivery (only when the facts say cards are delivered)                              */
/* ----------------------------------------------------------------------------------------------- */

export function ShippingContent({ legal = LEGAL }: Props) {
  if (!deliveryOffered(legal)) return null;
  const { areas, dispatchDays, deliveryDays, carrier } = legal.delivery;
  const charge = deliveryCharge(legal);
  const when = presentRows([
    known(dispatchDays) && { label: "Dispatch", text: `Within ${dayCount(dispatchDays)} of the confirmed order.` },
    known(deliveryDays) && { label: "Delivery", text: `Up to ${dayCount(deliveryDays)} after dispatch.` },
  ]);
  return (
    <>
      {areas && (
        <LegalSection title="Where we deliver">
          <p>{areas}</p>
        </LegalSection>
      )}
      {charge && (
        <LegalSection title="Delivery charge">
          <p>{charge}</p>
        </LegalSection>
      )}
      {(when.length > 0 || carrier) && (
        <LegalSection title="When it arrives">
          {when.length > 0 && <Rows rows={when} />}
          {carrier && <p>Cards are delivered by {carrier}.</p>}
        </LegalSection>
      )}
      <LegalSection title="Late or damaged cards">
        <p>
          If your card arrives damaged, or later than the delivery time we gave you (unless the delay was caused by force majeure), you get your money back. See{" "}
          <TextLink href="/refunds">Cancellation and refunds</TextLink>.
        </p>
      </LegalSection>
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */
/* Contact us                                                                                       */
/* ----------------------------------------------------------------------------------------------- */

/** The National Consumer Helpline and the Consumer Commissions (government facts, not client facts). */
function ConsumerHelp() {
  return (
    <Points
      items={[
        <>
          <strong>National Consumer Helpline</strong> (Government of India): call {CONSUMER_HELP.tollFree.join(" or ")} (toll-free), send a WhatsApp message or SMS to{" "}
          {CONSUMER_HELP.whatsApp}, or register a complaint at <OutLink href={CONSUMER_HELP.helplineUrl}>consumerhelpline.gov.in</OutLink>.
        </>,
        <>
          <strong>Consumer Commission</strong>: you can file a consumer complaint with the District Commission where you live or work, also online at{" "}
          <OutLink href={CONSUMER_HELP.commissionUrl}>e-jagriti.gov.in</OutLink>.
        </>,
      ]}
    />
  );
}

export function ContactContent({ legal = LEGAL }: Props) {
  const { support, tax } = legal;
  const who = presentRows([
    legal.entityName && { label: "Legal name", text: legal.entityName },
    legal.entityType && { label: "Type of business", text: legal.entityType },
    legal.postalAddress && { label: "Address", text: legal.postalAddress },
    tax.gstRegistered === true && tax.gstin && { label: "GSTIN", text: tax.gstin },
    { label: "Website", text: brand.domain },
  ]);
  const care = presentRows([
    support.email && { label: "Email", text: <MailLink email={support.email} /> },
    support.phone && { label: "Phone", text: <PhoneLink phone={support.phone} /> },
    support.hours && { label: "Hours", text: support.hours },
  ]);
  const officer = hasContact(legal) || !!legal.grievanceOfficer.designation;

  return (
    <>
      <LegalSection title="Who we are">
        <Rows rows={who} />
      </LegalSection>

      {care.length > 0 && (
        <LegalSection title="Customer care">
          <p>For questions about a card, a payment, a refund or your page.</p>
          <Rows rows={care} />
        </LegalSection>
      )}

      {officer && (
        <LegalSection id="grievance" title="Grievance officer">
          <p>For a complaint about the service, a payment or a refund, or about how we handle your personal data.</p>
          <Contact legal={legal} />
        </LegalSection>
      )}

      <LegalSection title="How we handle a complaint">
        <Points
          items={[
            <>We acknowledge it within {GRIEVANCE.acknowledgeHours} hours.</>,
            <>We send you a copy of the complaint as we recorded it, with a reference number so you can follow it.</>,
            <>We resolve it within one month of receiving it.</>,
            <>
              A question or complaint about your personal data is answered within 90 days at the latest, as the <TextLink href="/privacy">Privacy Notice</TextLink>{" "}
              explains.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection title="If you aren't satisfied">
        <ConsumerHelp />
        <p>
          For your personal data, you can complain to the Data Protection Board of India after using our grievance process. See the{" "}
          <TextLink href="/privacy">Privacy Notice</TextLink>.
        </p>
      </LegalSection>
    </>
  );
}

/* ----------------------------------------------------------------------------------------------- */
/* Terms of Use: what the customer buys, price, payment, renewal, refunds, delivery                 */
/* ----------------------------------------------------------------------------------------------- */

export function TermsPurchase({ legal = LEGAL }: Props) {
  const plans = shownPlans(legal);
  const label = billingLabel(legal);
  const quote = quotedPrice(legal);
  const { pricing, cancellation } = legal;
  return (
    <>
      <LegalSection id="purchase" title="What you buy">
        <p>
          You buy a printed {brand.name} card with a QR code and an NFC chip, and the page service the card opens: a page on {brand.domain} that you build and change
          yourself, and that every scan or tap of the card opens while your account is active.{" "}
          {quote ? (
            <>What you get is set in the quote you agree to before you order.</>
          ) : (
            <>
              What each plan includes is on the <TextLink href="/pricing">Pricing</TextLink> page.
            </>
          )}
        </p>
      </LegalSection>

      <LegalSection id="price" title="Price and payment">
        {plans.length > 0 && <Points items={plans.map((p) => `${p.name}: ${formatMoney(p.price, pricing.currency!)}${label ? ` (${label.toLowerCase()})` : ""}.`)} />}
        {quote ? (
          <>
            <p>
              The price depends on what you need. Before you order, we give you a quote with the total price, with all taxes included, and you order only if you agree
              to it (see <TextLink href="/pricing">Pricing</TextLink>).
            </p>
            <p>You don&apos;t pay in the app or on {brand.domain}.</p>
          </>
        ) : (
          <p>The prices on the Pricing page are the total you pay, with all taxes included.</p>
        )}
        {legal.payment.where && (
          <>
            <p>You can pay:</p>
            <PaymentPoints legal={legal} />
          </>
        )}
      </LegalSection>

      {pricing.billing === "one_time" && pricing.serviceTerm && (
        <LegalSection id="term" title="How long the service runs">
          <p>You pay once. {pricing.serviceTerm}</p>
        </LegalSection>
      )}
      {pricing.billing === "recurring" && (
        <LegalSection id="renewal" title="Renewal and non-payment">
          {pricing.period && <p>The price is charged again every {pricing.period}.</p>}
          {pricing.onNonPayment && <p>{pricing.onNonPayment}</p>}
          {cancellation.subscription && <p>{cancellation.subscription}</p>}
        </LegalSection>
      )}

      <LegalSection id="refunds" title="Cancellation and refunds">
        <p>
          How to cancel an order, when you get a refund and how it is paid are on the <TextLink href="/refunds">Cancellation and refunds</TextLink> page. Whatever it says,{" "}
          {refundRule(legal)}
        </p>
      </LegalSection>

      {deliveryOffered(legal) && (
        <LegalSection id="delivery" title="Delivery">
          <p>
            Where and how fast cards are delivered is on the <TextLink href="/shipping">Shipping and delivery</TextLink> page.
          </p>
        </LegalSection>
      )}
    </>
  );
}

/** Liability: the rights the law gives, then the lawyer's text when set. */
export function TermsLiability({ legal = LEGAL }: Props) {
  return (
    <LegalSection id="liability" title="Liability">
      <p>Nothing in these terms takes away the rights you have under the Consumer Protection Act, 2019.</p>
      {legal.liability && <p>{legal.liability}</p>}
    </LegalSection>
  );
}

export function TermsDisputes({ legal = LEGAL }: Props) {
  return (
    <LegalSection id="law" title="Disputes and law">
      <p>
        These terms are governed by the laws of India.
        {legal.governingCity && ` The courts at ${legal.governingCity} have jurisdiction.`}
      </p>
      <p>
        If something goes wrong, contact us first (<TextLink href="/contact">Contact us</TextLink>). We acknowledge a complaint within {GRIEVANCE.acknowledgeHours} hours
        and resolve it within one month.
      </p>
      <p>You can also turn to:</p>
      <ConsumerHelp />
    </LegalSection>
  );
}

/* ----------------------------------------------------------------------------------------------- */
/* Privacy Notice: payments                                                                         */
/* ----------------------------------------------------------------------------------------------- */

/** "When you buy a card": only when the facts say where customers pay. */
export function PrivacyPayments({ legal = LEGAL }: Props) {
  if (!legal.payment.where) return null;
  const { gateway } = legal.payment;
  const { carrier } = legal.delivery;
  return (
    <LegalSection id="payments" title="When you buy a card">
      <p>We keep invoices and payment records for the cards and {quotedPrice(legal) ? "services" : "plans"} you buy, as tax and accounting laws require.</p>
      {takesOnline(legal) && (
        <p>
          Online payments are handled by {gateway ? <strong>{gateway}</strong> : "the payment gateway"} on its own payment page. Your card number, its expiry date and CVV,
          your UPI PIN and your net-banking login are entered only there: {brand.name} never receives or stores them.
        </p>
      )}
      {deliveryOffered(legal) && (
        <p>
          To deliver a card, we use the name, postal address and mobile number you give for the order, only for the delivery
          {carrier ? <>, and share them with {carrier}, which delivers it.</> : "."}
        </p>
      )}
    </LegalSection>
  );
}

/** Rows for "Who helps us run the service": the payment gateway and the courier, when set. */
export function paymentProcessorRows(legal: LegalFacts = LEGAL) {
  return presentRows([
    takesOnline(legal) && legal.payment.gateway && { label: legal.payment.gateway, text: "Handles online payments (see When you buy a card)." },
    deliveryOffered(legal) && legal.delivery.carrier && { label: legal.delivery.carrier, text: "Delivers cards: gets the name, postal address and mobile number for the order." },
  ]);
}

/** Rows for "How long we keep data": invoices and payment records, when customers pay. */
export function paymentRetentionRows(legal: LegalFacts = LEGAL) {
  if (!legal.payment.where) return [];
  return [{ label: "Invoices and payment records", text: legal.payment.recordsKept ?? "As long as tax and accounting laws require." }];
}
