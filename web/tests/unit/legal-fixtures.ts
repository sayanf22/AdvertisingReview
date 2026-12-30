import type { LegalFacts } from "@/lib/legal";

/** Legal facts for the unit tests: nothing set, every field set with fixed plans, and every field set with a quoted price (example values only). */
export const EMPTY_LEGAL: LegalFacts = {
  entityName: null,
  entityType: null,
  postalAddress: null,
  grievanceOfficer: { name: null, designation: null, email: null, phone: null },
  support: { email: null, phone: null, hours: null },
  governingCity: null,
  pricing: { mode: null, currency: null, plans: [], billing: null, period: null, serviceTerm: null, onNonPayment: null },
  tax: { gstRegistered: null, gstin: null },
  payment: { where: null, shopMethods: [], gateway: null, recordsKept: null },
  refunds: { windowDays: null, conditions: [], processingDays: null, method: null },
  cancellation: { rules: [], charge: null, subscription: null },
  delivery: { offered: null, areas: null, charge: null, dispatchDays: null, deliveryDays: null, carrier: null },
  liability: null,
};

export const FILLED_LEGAL: LegalFacts = {
  entityName: "Example Traders",
  entityType: "sole proprietorship",
  postalAddress: "12 Market Road, Pune 411001",
  grievanceOfficer: { name: "Asha Rao", designation: "Grievance Officer", email: "grievance@example.test", phone: "+91 98765 43210" },
  support: { email: "help@example.test", phone: "+91 91234 56789", hours: "Monday to Saturday, 10 am to 6 pm" },
  governingCity: "Pune",
  pricing: {
    mode: "plans",
    currency: "INR",
    plans: [{ name: "Card and page", price: 1499, includes: ["One printed QR and NFC card", "Your page, with the editor and scan counts"] }],
    billing: "one_time",
    period: null,
    serviceTerm: "The page stays live for 12 months from activation.",
    onNonPayment: null,
  },
  tax: { gstRegistered: true, gstin: "27ABCDE1234F1Z5" },
  payment: { where: "both", shopMethods: ["Cash", "UPI"], gateway: "Example Payments Private Limited", recordsKept: "8 years, as tax law requires." },
  refunds: { windowDays: 7, conditions: ["The card hasn't been set up yet."], processingDays: 5, method: "To the account or card you paid with." },
  cancellation: { rules: ["You can cancel until the card is handed over or dispatched."], charge: 0, subscription: null },
  delivery: { offered: true, areas: "Within Maharashtra.", charge: 50, dispatchDays: 2, deliveryDays: 5, carrier: "Example Couriers" },
  liability: "Our total liability is limited to the price you paid.",
};

/** Every needed field set, with the price quoted per customer requirement (no plans, no billing). The currency is there for the delivery charge. */
export const QUOTE_LEGAL: LegalFacts = {
  ...FILLED_LEGAL,
  pricing: { mode: "quote", currency: "INR", plans: [], billing: null, period: null, serviceTerm: null, onNonPayment: null },
};