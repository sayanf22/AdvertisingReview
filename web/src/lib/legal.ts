/**
 * Business facts for the legal pages (/terms, /privacy, /pricing, /refunds, /contact and /shipping) that
 * only the client can give. Every field is empty (null, or an empty list) until the client sends it; the
 * pages render nothing for an empty field (no label, no placeholder), or only the rule the law sets.
 * `npm run check:release` (scripts/check-release.ts) lists the fields the enabled pages still need and
 * fails, so the site doesn't go live without them (deploy/RUNBOOK.md, "Before go-live"). Sources and open
 * items: docs/legal-dpdp.md and docs/legal-paid-service.md.
 *
 * Fields that hold text are shown as written, so write them as full sentences or list lines in plain
 * English. Amounts are in `pricing.currency`; day counts are calendar days. With `pricing.mode: "quote"`
 * no price is shown: the pages say the price is quoted for each customer's requirements before they
 * order, and that payment isn't made in the app or on the website.
 */
export type Plan = {
  /** Heading on the Pricing page, for example "Card and page". */
  name: string;
  /**
   * The total the customer pays for this plan, every tax and charge included (one figure, Consumer
   * Protection (E-Commerce) Rules 2020 r. 7(1)(e)). Delivery, when offered, is shown separately.
   */
  price: number;
  /** What the price includes, one line each, for example "One printed QR and NFC card". */
  includes: string[];
};

export type LegalFacts = {
  /** Legal name of the business that runs Designtotap (the Data Fiduciary and the seller). */
  entityName: string | null;
  /** For example "sole proprietorship" or "private limited company". */
  entityType: string | null;
  postalAddress: string | null;
  /**
   * The grievance officer: answers complaints about the service (E-Commerce Rules r. 4(4)) and questions
   * and grievances about personal data (DPDP Act s. 8(9), Rules r. 9).
   */
  grievanceOfficer: { name: string | null; designation: string | null; email: string | null; phone: string | null };
  /** Customer care (E-Commerce Rules r. 4(2)(d)). `hours` is optional, for example "Monday to Saturday, 10 am to 6 pm". */
  support: { email: string | null; phone: string | null; hours: string | null };
  /** City whose courts hear disputes under the Terms. */
  governingCity: string | null;
  pricing: {
    /**
     * How prices are set. "plans": fixed plans with their prices on the Pricing page (needs `currency`,
     * `plans` and `billing`). "quote": the price depends on each customer's requirements and is quoted
     * before they order; no price is shown and `currency`, `plans` and `billing` aren't needed (`currency`
     * only for a cancellation or delivery charge). Payment is never made in the app or on the website.
     */
    mode: "plans" | "quote" | null;
    /** ISO 4217 currency code, for example "INR". */
    currency: string | null;
    /** The plans on sale ("plans" mode only). Empty until the client sets the price. */
    plans: Plan[];
    /** One payment, or a payment that repeats every `period`. Needed in "plans" mode; optional with a quote. */
    billing: "one_time" | "recurring" | null;
    /** Recurring billing only. */
    period: "month" | "year" | null;
    /** One-time billing only: one sentence on how long the payment keeps the page service running. */
    serviceTerm: string | null;
    /** Recurring billing only: one sentence on what happens to the page and the card when a renewal isn't paid. */
    onNonPayment: string | null;
  };
  tax: {
    /** Whether the business is registered for GST. */
    gstRegistered: boolean | null;
    /** GST identification number. Optional: shown on the Pricing and Contact pages when set. */
    gstin: string | null;
  };
  payment: {
    /** Where customers pay. */
    where: "shop" | "online" | "both" | null;
    /** Ways to pay in the shop, one each, for example "Cash" or "UPI". Needed when `where` is shop or both. */
    shopMethods: string[];
    /**
     * Company name of the online payment gateway (a Data Processor in the Privacy Notice). Needed when
     * `where` is online or both. The app has no payment integration; this only describes the gateway.
     */
    gateway: string | null;
    /** How long invoices and payment records are kept, as one sentence, for example the period tax law sets. */
    recordsKept: string | null;
  };
  refunds: {
    /** Days after payment within which a refund can be asked for. */
    windowDays: number | null;
    /** When a refund is given, one line each. */
    conditions: string[];
    /** Days to pay an accepted refund. */
    processingDays: number | null;
    /** Where an accepted refund is paid, for example "To the account or card you paid with." */
    method: string | null;
  };
  cancellation: {
    /** How and until when an order can be cancelled, one line each. */
    rules: string[];
    /** Charge for cancelling after the purchase is confirmed. 0 means no charge. */
    charge: number | null;
    /** Recurring billing only: one sentence on how to stop the renewal and what happens to the page. */
    subscription: string | null;
  };
  delivery: {
    /** Whether cards are delivered. Only true shows the Shipping and delivery page. */
    offered: boolean | null;
    /** Where cards are delivered, as one sentence. */
    areas: string | null;
    /** Delivery charge per order. 0 means free delivery. */
    charge: number | null;
    /** Days from the confirmed order to dispatch. */
    dispatchDays: number | null;
    /** Days from dispatch to delivery. */
    deliveryDays: number | null;
    /** Courier or delivery company. Optional; named in the Privacy Notice when set. */
    carrier: string | null;
  };
  /** Limitation of liability, written by the lawyer. Optional; the Terms show it when set. */
  liability: string | null;
};

export const LEGAL: LegalFacts = {
  entityName: null,
  entityType: null,
  postalAddress: null,
  grievanceOfficer: { name: null, designation: null, email: null, phone: null },
  support: { email: null, phone: null, hours: null },
  governingCity: null,
  // The client, 31 December 2026: the cost "can be as per the requirements and not from the app".
  pricing: { mode: "quote", currency: null, plans: [], billing: null, period: null, serviceTerm: null, onNonPayment: null },
  tax: { gstRegistered: null, gstin: null },
  payment: { where: null, shopMethods: [], gateway: null, recordsKept: null },
  refunds: { windowDays: null, conditions: [], processingDays: null, method: null },
  cancellation: { rules: [], charge: null, subscription: null },
  delivery: { offered: null, areas: null, charge: null, dispatchDays: null, deliveryDays: null, carrier: null },
  liability: null,
};

/**
 * Version of the legal pages (the date they were last changed). Stored on the account with the consent
 * at card sign-up (users.consent_version). Change it whenever the text changes.
 */
export const NOTICE_VERSION = "2026-12-31";

/**
 * Government contacts for consumers, shown on the Contact page and in the Terms. Not client facts.
 * Sources (docs/legal-paid-service.md): consumerhelpline.gov.in, consumeraffairs.gov.in/pages/nch and the
 * PIB release on e-Jagriti (1 January 2025).
 */
export const CONSUMER_HELP = {
  helplineUrl: "https://consumerhelpline.gov.in",
  tollFree: ["1915", "1800-11-4000"],
  whatsApp: "8800001915",
  commissionUrl: "https://e-jagriti.gov.in",
} as const;

/** Grievance officer timelines from the E-Commerce Rules r. 4(5): acknowledge in 48 hours, resolve in one month. */
export const GRIEVANCE = { acknowledgeHours: 48 } as const;

const filled = (s: string | null | undefined) => !!s?.trim();
const count = (n: number | null | undefined) => typeof n === "number" && Number.isFinite(n) && n >= 0;
const lines = (list: string[] | null | undefined) => !!list && list.length > 0 && list.every(filled);

/** True when `code` is a currency Intl can format. */
export function validCurrency(code: string | null | undefined): code is string {
  if (!filled(code)) return false;
  try {
    new Intl.NumberFormat("en-IN", { style: "currency", currency: code! });
    return /^[A-Z]{3}$/.test(code!);
  } catch {
    return false;
  }
}

/** "₹499" (whole amounts without decimals). Falls back to "INR 499" if the code can't be formatted. */
export function formatMoney(amount: number, currency: string) {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency,
      minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount}`;
  }
}

/** Prices are quoted per customer requirement: no plans or prices on the pages. */
export const quotedPrice = (legal: LegalFacts = LEGAL) => legal.pricing.mode === "quote";

/** Plans that can be shown ("plans" mode only): a name, a price and at least one line of what it includes. */
export const shownPlans = (legal: LegalFacts = LEGAL) =>
  legal.pricing.mode === "plans" && validCurrency(legal.pricing.currency)
    ? legal.pricing.plans.filter((p) => filled(p.name) && count(p.price) && lines(p.includes))
    : [];

export const takesOnline = (legal: LegalFacts = LEGAL) => legal.payment.where === "online" || legal.payment.where === "both";
export const takesInShop = (legal: LegalFacts = LEGAL) => legal.payment.where === "shop" || legal.payment.where === "both";

/** The Shipping and delivery page exists (and is linked) only when the config says cards are delivered. */
export const deliveryOffered = (legal: LegalFacts = LEGAL) => legal.delivery.offered === true;

export type LegalLink = { href: string; label: string; short: string };

/** The legal pages for footers and sign-in screens, in order. Shipping only when cards are delivered. */
export function legalLinks(legal: LegalFacts = LEGAL): LegalLink[] {
  return [
    { href: "/terms", label: "Terms of Use", short: "Terms" },
    { href: "/privacy", label: "Privacy Notice", short: "Privacy" },
    { href: "/pricing", label: "Pricing", short: "Pricing" },
    { href: "/refunds", label: "Cancellation and refunds", short: "Refunds" },
    ...(deliveryOffered(legal) ? [{ href: "/shipping", label: "Shipping and delivery", short: "Shipping" }] : []),
    { href: "/contact", label: "Contact us", short: "Contact" },
  ];
}

export type MissingField = { field: string; need: string };

/**
 * The fields the enabled pages still need, with what each is for. Depends on the config itself: fixed
 * plans need the currency, the plans and the billing, a quoted price needs none of them, a recurring
 * price needs the renewal rules, online payment needs the gateway, delivery needs the delivery terms. Optional fields (customer care hours, GSTIN, courier, liability text) are not listed.
 */
export function missingLegalFields(legal: LegalFacts = LEGAL): MissingField[] {
  const missing: MissingField[] = [];
  const need = (ok: boolean, field: string, text: string) => {
    if (!ok) missing.push({ field, need: text });
  };
  const { grievanceOfficer: g, support, pricing, tax, payment, refunds, cancellation, delivery } = legal;

  need(filled(legal.entityName), "entityName", "legal name of the business (all pages)");
  need(filled(legal.entityType), "entityType", "type of business, for example sole proprietorship (Terms, Privacy, Contact)");
  need(filled(legal.postalAddress), "postalAddress", "postal address (Contact, Terms, Privacy)");
  need(filled(g.name), "grievanceOfficer.name", "grievance officer's name (Contact, Privacy)");
  need(filled(g.designation), "grievanceOfficer.designation", "grievance officer's designation (Contact)");
  need(filled(g.email), "grievanceOfficer.email", "grievance officer's email (Contact, Privacy)");
  need(filled(g.phone), "grievanceOfficer.phone", "grievance officer's phone (Contact, Privacy)");
  need(filled(support.email), "support.email", "customer care email (Contact)");
  need(filled(support.phone), "support.phone", "customer care phone (Contact)");
  need(filled(legal.governingCity), "governingCity", "city whose courts hear disputes (Terms)");

  need(pricing.mode !== null, "pricing.mode", "fixed plans with prices, or a price quoted for each customer's requirements (Pricing, Terms)");
  if (pricing.mode === "plans") {
    need(validCurrency(pricing.currency), "pricing.currency", "currency code, for example INR (Pricing)");
    if (pricing.plans.length === 0) need(false, "pricing.plans", "at least one plan with its name, total price and what it includes (Pricing, Terms)");
    pricing.plans.forEach((p, i) => {
      need(filled(p.name), `pricing.plans[${i}].name`, "plan name (Pricing)");
      need(count(p.price), `pricing.plans[${i}].price`, "total price, taxes included (Pricing)");
      need(lines(p.includes), `pricing.plans[${i}].includes`, "what the price includes, one line each (Pricing)");
    });
    need(pricing.billing !== null, "pricing.billing", "one-time or recurring payment (Pricing, Terms)");
  }
  // A quote shows no amount, but a cancellation or delivery charge is an amount and needs its currency.
  const charged = (n: number | null) => count(n) && n! > 0;
  if (quotedPrice(legal) && (charged(cancellation.charge) || (deliveryOffered(legal) && charged(delivery.charge)))) {
    need(validCurrency(pricing.currency), "pricing.currency", "currency code for the cancellation or delivery charge, for example INR (Refunds, Shipping)");
  }
  if (pricing.billing === "one_time") need(filled(pricing.serviceTerm), "pricing.serviceTerm", "how long one payment keeps the page running (Pricing, Terms)");
  if (pricing.billing === "recurring") {
    need(pricing.period !== null, "pricing.period", "how often the payment repeats, month or year (Pricing, Terms)");
    need(filled(pricing.onNonPayment), "pricing.onNonPayment", "what happens when a renewal isn't paid (Terms)");
    need(filled(cancellation.subscription), "cancellation.subscription", "how to stop the renewal (Refunds, Terms)");
  }

  need(tax.gstRegistered !== null, "tax.gstRegistered", "whether the business is registered for GST (Pricing)");

  need(payment.where !== null, "payment.where", "where customers pay: shop, online or both (Pricing, Terms, Privacy)");
  if (takesInShop(legal)) need(lines(payment.shopMethods), "payment.shopMethods", "ways to pay in the shop (Pricing)");
  if (takesOnline(legal)) need(filled(payment.gateway), "payment.gateway", "online payment gateway's company name (Pricing, Privacy)");
  need(filled(payment.recordsKept), "payment.recordsKept", "how long invoices and payment records are kept (Privacy)");

  need(count(refunds.windowDays), "refunds.windowDays", "days after payment to ask for a refund (Refunds)");
  need(lines(refunds.conditions), "refunds.conditions", "when a refund is given, one line each (Refunds)");
  need(count(refunds.processingDays), "refunds.processingDays", "days to pay an accepted refund (Refunds)");
  need(filled(refunds.method), "refunds.method", "where a refund is paid (Refunds)");
  need(lines(cancellation.rules), "cancellation.rules", "how and until when an order can be cancelled (Refunds)");
  need(count(cancellation.charge), "cancellation.charge", "cancellation charge, 0 for none (Refunds)");

  need(delivery.offered !== null, "delivery.offered", "whether cards are delivered (Shipping page shown only if yes)");
  if (deliveryOffered(legal)) {
    need(filled(delivery.areas), "delivery.areas", "where cards are delivered (Shipping)");
    need(count(delivery.charge), "delivery.charge", "delivery charge, 0 for free (Shipping, Pricing)");
    need(count(delivery.dispatchDays), "delivery.dispatchDays", "days from order to dispatch (Shipping)");
    need(count(delivery.deliveryDays), "delivery.deliveryDays", "days from dispatch to delivery (Shipping)");
  }
  return missing;
}
