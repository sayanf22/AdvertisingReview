import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatMoney, LEGAL, legalLinks, missingLegalFields, NOTICE_VERSION, validCurrency, type LegalFacts } from "@/lib/legal";
import { EMPTY_LEGAL, FILLED_LEGAL } from "./legal-fixtures";

/** The release check (npm run check:release) lists the client's legal facts that the enabled pages still need. */
describe("legal facts", () => {
  const fields = (legal: LegalFacts) => missingLegalFields(legal).map((m) => m.field);

  it("lists every field the pages need while the config is empty, each with what it is for", () => {
    const missing = missingLegalFields(EMPTY_LEGAL);
    expect(missing.map((m) => m.field)).toEqual([
      "entityName",
      "entityType",
      "postalAddress",
      "grievanceOfficer.name",
      "grievanceOfficer.designation",
      "grievanceOfficer.email",
      "grievanceOfficer.phone",
      "support.email",
      "support.phone",
      "governingCity",
      "pricing.currency",
      "pricing.plans",
      "pricing.billing",
      "tax.gstRegistered",
      "payment.where",
      "payment.recordsKept",
      "refunds.windowDays",
      "refunds.conditions",
      "refunds.processingDays",
      "refunds.method",
      "cancellation.rules",
      "cancellation.charge",
      "delivery.offered",
    ]);
    for (const m of missing) expect(m.need.length, m.field).toBeGreaterThan(10);
    // Spaces only count as empty.
    expect(fields({ ...FILLED_LEGAL, entityName: "   " })).toEqual(["entityName"]);
  });

  it("lists nothing once every needed field is filled (hours, GSTIN, courier and liability stay optional)", () => {
    expect(missingLegalFields(FILLED_LEGAL)).toEqual([]);
    expect(
      missingLegalFields({
        ...FILLED_LEGAL,
        support: { ...FILLED_LEGAL.support, hours: null },
        tax: { gstRegistered: true, gstin: null },
        delivery: { ...FILLED_LEGAL.delivery, carrier: null },
        liability: null,
      }),
    ).toEqual([]);
    expect(fields({ ...FILLED_LEGAL, grievanceOfficer: { ...FILLED_LEGAL.grievanceOfficer, email: null } })).toEqual(["grievanceOfficer.email"]);
  });

  it("asks for the facts each choice brings with it", () => {
    // Recurring billing: period, what happens on non-payment, how to stop the renewal.
    const recurring: LegalFacts = { ...FILLED_LEGAL, pricing: { ...FILLED_LEGAL.pricing, billing: "recurring", serviceTerm: null } };
    expect(fields(recurring)).toEqual(["pricing.period", "pricing.onNonPayment", "cancellation.subscription"]);
    // One-time billing: how long the service runs.
    expect(fields({ ...FILLED_LEGAL, pricing: { ...FILLED_LEGAL.pricing, serviceTerm: null } })).toEqual(["pricing.serviceTerm"]);
    // Online payment needs the gateway; shop payment needs the ways to pay.
    expect(fields({ ...FILLED_LEGAL, payment: { ...FILLED_LEGAL.payment, where: "online", gateway: null } })).toEqual(["payment.gateway"]);
    expect(fields({ ...FILLED_LEGAL, payment: { ...FILLED_LEGAL.payment, where: "shop", shopMethods: [] } })).toEqual(["payment.shopMethods"]);
    // Delivery on needs its terms; delivery off needs nothing more.
    const delivering: LegalFacts = { ...FILLED_LEGAL, delivery: { offered: true, areas: null, charge: null, dispatchDays: null, deliveryDays: null, carrier: null } };
    expect(fields(delivering)).toEqual(["delivery.areas", "delivery.charge", "delivery.dispatchDays", "delivery.deliveryDays"]);
    expect(fields({ ...FILLED_LEGAL, delivery: { ...EMPTY_LEGAL.delivery, offered: false } })).toEqual([]);
    // Each plan is checked; a bad currency or a negative amount counts as missing.
    const badPlan: LegalFacts = { ...FILLED_LEGAL, pricing: { ...FILLED_LEGAL.pricing, currency: "rupees", plans: [{ name: "", price: -1, includes: [] }] } };
    expect(fields(badPlan)).toEqual(["pricing.currency", "pricing.plans[0].name", "pricing.plans[0].price", "pricing.plans[0].includes"]);
  });

  it("links the Shipping page only when cards are delivered", () => {
    const hrefs = (legal: LegalFacts) => legalLinks(legal).map((l) => l.href);
    expect(hrefs(EMPTY_LEGAL)).toEqual(["/terms", "/privacy", "/pricing", "/refunds", "/contact"]);
    expect(hrefs({ ...EMPTY_LEGAL, delivery: { ...EMPTY_LEGAL.delivery, offered: false } })).not.toContain("/shipping");
    expect(hrefs(FILLED_LEGAL)).toEqual(["/terms", "/privacy", "/pricing", "/refunds", "/shipping", "/contact"]);
  });

  it("formats money and checks currency codes", () => {
    expect(validCurrency("INR")).toBe(true);
    expect(validCurrency("inr")).toBe(false);
    expect(validCurrency(null)).toBe(false);
    expect(formatMoney(499, "INR")).toBe("₹499");
    expect(formatMoney(1499.5, "INR")).toBe("₹1,499.50");
  });

  it("npm run check:release prints each missing field with what it is for and exits 1", { timeout: 30_000 }, () => {
    const run = spawnSync(process.execPath, [path.join("node_modules", "tsx", "dist", "cli.mjs"), path.join("scripts", "check-release.ts")], { encoding: "utf8" });
    const missing = missingLegalFields();
    if (missing.length === 0) {
      expect(run.status).toBe(0);
      expect(run.stdout).toContain("Legal details are filled in.");
      return;
    }
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`Legal details missing in src/lib/legal.ts (${missing.length})`);
    for (const { field, need } of missing) expect(run.stderr).toContain(`  - ${field}: ${need}`);
  });

  it("checks the shipped config the same way and dates the notice", () => {
    expect(missingLegalFields()).toEqual(missingLegalFields(LEGAL));
    expect(NOTICE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
