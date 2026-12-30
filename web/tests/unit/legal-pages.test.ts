import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ContactContent,
  paymentProcessorRows,
  paymentRetentionRows,
  PricingContent,
  pricingIntro,
  PrivacyPayments,
  RefundsContent,
  ShippingContent,
  TermsDisputes,
  TermsLiability,
  TermsPurchase,
} from "@/components/site/legal-paid";
import type { LegalFacts } from "@/lib/legal";
import { EMPTY_LEGAL, FILLED_LEGAL, QUOTE_LEGAL } from "./legal-fixtures";

/**
 * The paid-service parts of the legal pages, rendered with no facts (as shipped) and with every fact:
 * empty facts render nothing (no label, no number, no placeholder), set facts appear as written, and the
 * rules the law sets are always there.
 */

type Part = FunctionComponent<{ legal?: LegalFacts }>;
const PARTS: [string, Part][] = [
  ["Pricing", PricingContent],
  ["Refunds", RefundsContent],
  ["Shipping", ShippingContent],
  ["Contact", ContactContent],
  ["Terms purchase", TermsPurchase],
  ["Terms liability", TermsLiability],
  ["Terms disputes", TermsDisputes],
  ["Privacy payments", PrivacyPayments],
];

function render(part: Part, legal: LegalFacts) {
  const html = renderToStaticMarkup(createElement(part, { legal }));
  const text = html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
  return { html, text };
}

const headings = (html: string) => [...html.matchAll(/<h2[^>]*>([^<]*)<\/h2>/g)].map((m) => m[1]!.replace(/&#x27;/g, "'"));

describe("legal pages with no facts", () => {
  it.each(PARTS)("%s renders no empty label, number or placeholder", (_, part) => {
    const { text } = render(part, EMPTY_LEGAL);
    expect(text).not.toMatch(/\bnull\b|undefined|NaN|TBD|TODO|placeholder|lorem|₹|INR|GSTIN|\[|\{|:\s*\.|:\s*$/i);
    // No label left without its value.
    expect(text).not.toMatch(/\b(Legal name|Type of business|Address|Email|Phone|Hours|Designation|Name|Dispatch|Delivery)\s*(Legal name|Type of business|Address|Website|Email|Phone|Hours|$)/);
  });

  it("shows only the sections that have facts or a rule the law sets", () => {
    expect(headings(render(PricingContent, EMPTY_LEGAL).html)).toEqual(["Before you buy"]);
    expect(headings(render(RefundsContent, EMPTY_LEGAL).html)).toEqual(["Cancelling an order", "Refunds", "How refunds are paid", "How to ask"]);
    expect(headings(render(ContactContent, EMPTY_LEGAL).html)).toEqual(["Who we are", "How we handle a complaint", "If you aren't satisfied"]);
    expect(headings(render(TermsPurchase, EMPTY_LEGAL).html)).toEqual(["What you buy", "Price and payment", "Cancellation and refunds"]);
    expect(render(ShippingContent, EMPTY_LEGAL).html).toBe("");
    expect(render(PrivacyPayments, EMPTY_LEGAL).html).toBe("");
    expect(paymentProcessorRows(EMPTY_LEGAL)).toEqual([]);
    expect(paymentRetentionRows(EMPTY_LEGAL)).toEqual([]);
  });

  it("states the rules the law sets, with no invented numbers", () => {
    const refunds = render(RefundsContent, EMPTY_LEGAL).text;
    expect(refunds).toContain("If there is a charge for cancelling a confirmed order, we pay you the same amount whenever we cancel a confirmed order ourselves.");
    expect(refunds).toContain("you get your money back if the card or the page service is defective or deficient");
    expect(refunds).toContain("within a reasonable time");
    expect(refunds).not.toMatch(/\d+ days?/);
    const contact = render(ContactContent, EMPTY_LEGAL).text;
    for (const rule of ["within 48 hours", "a copy of the complaint", "within one month", "1915", "1800-11-4000", "8800001915", "consumerhelpline.gov.in", "e-jagriti.gov.in"]) {
      expect(contact, rule).toContain(rule);
    }
    const terms = render(TermsDisputes, EMPTY_LEGAL).text;
    expect(terms).toContain("laws of India");
    expect(terms).not.toContain("courts at");
    expect(render(TermsLiability, EMPTY_LEGAL).text).toBe("Liability Nothing in these terms takes away the rights you have under the Consumer Protection Act, 2019.");
  });
});

describe("legal pages with every fact", () => {
  it("Pricing shows each plan with its total price, billing, tax, delivery charge and ways to pay", () => {
    const { text } = render(PricingContent, FILLED_LEGAL);
    for (const fact of [
      "Card and page",
      "₹1,499",
      "One-time payment",
      "One printed QR and NFC card",
      "the total you pay, with all taxes included",
      "The prices include GST.",
      "GSTIN: 27ABCDE1234F1Z5",
      "Delivery costs ₹50 per order",
      "The page stays live for 12 months from activation.",
      "In the shop, by Cash, UPI.",
      "Online, through Example Payments Private Limited.",
      "Shipping and delivery",
    ]) {
      expect(text, fact).toContain(fact);
    }
    expect(render(PricingContent, { ...FILLED_LEGAL, tax: { gstRegistered: false, gstin: null } }).text).toContain("We aren't registered for GST, so we don't charge GST.");
  });

  it("Refunds shows the window, conditions, timeline and charge; a cancellation charge is matched both ways", () => {
    const { text } = render(RefundsContent, FILLED_LEGAL);
    for (const fact of ["within 7 days of paying", "The card hasn't been set up yet.", "within 5 days", "To the account or card you paid with.", "Cancelling costs nothing.", "delivered later"]) {
      expect(text, fact).toContain(fact);
    }
    const charged = render(RefundsContent, { ...FILLED_LEGAL, cancellation: { ...FILLED_LEGAL.cancellation, charge: 100 } }).text;
    expect(charged).toContain("costs ₹100. If we cancel a confirmed order ourselves, we pay you the same ₹100.");
  });

  it("Shipping shows the areas, charge, times and courier; it is empty when delivery is off", () => {
    const { text } = render(ShippingContent, FILLED_LEGAL);
    for (const fact of ["Within Maharashtra.", "Delivery costs ₹50 per order", "Within 2 days of the confirmed order.", "Up to 5 days after dispatch.", "Example Couriers"]) {
      expect(text, fact).toContain(fact);
    }
    expect(render(ShippingContent, { ...FILLED_LEGAL, delivery: { ...FILLED_LEGAL.delivery, offered: false } }).html).toBe("");
    expect(render(PricingContent, { ...FILLED_LEGAL, delivery: { ...FILLED_LEGAL.delivery, offered: false } }).text).not.toContain("Shipping");
  });

  it("Contact shows the business, customer care and the grievance officer", () => {
    const { text, html } = render(ContactContent, FILLED_LEGAL);
    for (const fact of ["Example Traders", "sole proprietorship", "12 Market Road, Pune 411001", "27ABCDE1234F1Z5", "help@example.test", "Monday to Saturday", "Asha Rao", "Grievance Officer", "grievance@example.test"]) {
      expect(text, fact).toContain(fact);
    }
    expect(html).toContain('href="tel:+919876543210"');
    expect(html).toContain('href="https://consumerhelpline.gov.in" target="_blank" rel="noopener noreferrer"');
  });

  it("Terms show the plan, payment, service term, delivery, liability and courts; recurring billing shows renewal", () => {
    const purchase = render(TermsPurchase, FILLED_LEGAL).text;
    for (const fact of ["Card and page: ₹1,499 (one-time payment).", "In the shop, by Cash, UPI.", "The page stays live for 12 months from activation.", "Shipping and delivery"]) {
      expect(purchase, fact).toContain(fact);
    }
    expect(render(TermsLiability, FILLED_LEGAL).text).toContain("Our total liability is limited to the price you paid.");
    expect(render(TermsDisputes, FILLED_LEGAL).text).toContain("The courts at Pune have jurisdiction.");
    const recurring: LegalFacts = {
      ...FILLED_LEGAL,
      pricing: { ...FILLED_LEGAL.pricing, billing: "recurring", period: "year", serviceTerm: null, onNonPayment: "If a renewal isn't paid, the page goes offline until it is." },
      cancellation: { ...FILLED_LEGAL.cancellation, subscription: "Tell us before the renewal date to stop it." },
    };
    const renewal = render(TermsPurchase, recurring);
    expect(headings(renewal.html)).toContain("Renewal and non-payment");
    expect(renewal.text).toContain("(every year)");
    expect(renewal.text).toContain("The price is charged again every year.");
    expect(renewal.text).toContain("If a renewal isn't paid, the page goes offline until it is.");
    expect(render(RefundsContent, recurring).text).toContain("Tell us before the renewal date to stop it.");
  });

  it("the Privacy Notice names the gateway and the courier, lists the payment data it never stores, and keeps invoices", () => {
    const { text } = render(PrivacyPayments, FILLED_LEGAL);
    expect(text).toContain("Online payments are handled by Example Payments Private Limited");
    expect(text).toContain("card number, its expiry date and CVV, your UPI PIN and your net-banking login");
    expect(text).toContain("never receives or stores them");
    expect(text).toContain("share them with Example Couriers");
    expect(paymentProcessorRows(FILLED_LEGAL).map((r) => r.label)).toEqual(["Example Payments Private Limited", "Example Couriers"]);
    expect(paymentRetentionRows(FILLED_LEGAL)).toEqual([{ label: "Invoices and payment records", text: "8 years, as tax law requires." }]);
    // Paying only in the shop: no gateway named, no card-data sentence.
    const shopOnly: LegalFacts = { ...FILLED_LEGAL, payment: { ...FILLED_LEGAL.payment, where: "shop" } };
    expect(render(PrivacyPayments, shopOnly).text).not.toContain("Example Payments");
    expect(paymentProcessorRows(shopOnly).map((r) => r.label)).toEqual(["Example Couriers"]);
  });
});

describe("legal pages with a quoted price", () => {
  const quoteOnly: LegalFacts = { ...EMPTY_LEGAL, pricing: { ...EMPTY_LEGAL.pricing, mode: "quote" } };

  it.each(PARTS)("%s renders no empty label, number or placeholder with only the quote mode set", (_, part) => {
    const { text } = render(part, quoteOnly);
    expect(text).not.toMatch(/\bnull\b|undefined|NaN|TBD|TODO|placeholder|lorem|₹|INR|GSTIN|\[|\{|:\s*\.|:\s*$/i);
  });

  it("Pricing says the price is quoted for the customer's requirements before the order, and isn't paid in the app", () => {
    const { html, text } = render(PricingContent, quoteOnly);
    expect(headings(html)).toEqual(["Prices", "Before you buy"]);
    for (const fact of [
      "The price depends on what you need. There is no fixed price list.",
      "Before you order, we give you a quote with what you get and the total price, with all taxes included. You order only if you agree to it.",
      "You don't pay in the app or on",
      "Asking for a quote, questions and complaints: Contact us",
    ]) {
      expect(text, fact).toContain(fact);
    }
    expect(pricingIntro(quoteOnly)).toMatch(/^How the price of a .+ card and page is set, and where you pay\.$/);
    expect(pricingIntro(FILLED_LEGAL)).toMatch(/card and page cost, what the price includes and how to pay\.$/);
  });

  it("Pricing with every fact shows no plan or price, only the facts that still apply", () => {
    const { text } = render(PricingContent, QUOTE_LEGAL);
    for (const fact of ["Quoted prices include GST.", "GSTIN: 27ABCDE1234F1Z5", "Delivery costs ₹50 per order", "In the shop, by Cash, UPI.", "Online, through Example Payments Private Limited."]) {
      expect(text, fact).toContain(fact);
    }
    for (const plan of ["Card and page", "₹1,499", "One-time payment", "Each price is the total you pay"]) expect(text, plan).not.toContain(plan);
    // Plans left in the config are not shown while quoting.
    expect(render(PricingContent, { ...QUOTE_LEGAL, pricing: { ...QUOTE_LEGAL.pricing, plans: FILLED_LEGAL.pricing.plans } }).text).not.toContain("₹1,499");
  });

  it("Terms, Refunds and the Privacy Notice speak of the quote, not of plans", () => {
    const purchase = render(TermsPurchase, quoteOnly).text;
    expect(purchase).toContain("What you get is set in the quote you agree to before you order.");
    expect(purchase).toContain("Before you order, we give you a quote with the total price, with all taxes included");
    expect(purchase).toContain("You don't pay in the app or on");
    expect(purchase).toContain("isn't what was described or agreed in your quote");
    expect(purchase).not.toMatch(/each plan|prices on the Pricing page/);
    expect(headings(render(TermsPurchase, quoteOnly).html)).toEqual(["What you buy", "Price and payment", "Cancellation and refunds"]);
    expect(render(TermsPurchase, QUOTE_LEGAL).text).not.toContain("₹1,499");
    expect(render(RefundsContent, quoteOnly).text).toContain("isn't what was described or agreed in your quote");
    expect(render(PrivacyPayments, QUOTE_LEGAL).text).toContain("for the cards and services you buy");
  });
});
