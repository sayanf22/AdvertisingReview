import { describe, expect, it } from "vitest";
import { LEGAL, missingLegalFields, NOTICE_VERSION, REQUIRED_LEGAL_FIELDS, type LegalFacts } from "@/lib/legal";

/** The release check (npm run check:release) lists the client's legal facts that are still empty. */
describe("legal facts", () => {
  it("lists every required field while the config is empty", () => {
    const empty: LegalFacts = {
      entityName: null,
      entityType: null,
      postalAddress: null,
      grievanceOfficer: { name: null, email: null, phone: null },
      governingCity: null,
      fees: null,
    };
    expect(missingLegalFields(empty)).toEqual([...REQUIRED_LEGAL_FIELDS]);
    // Spaces only count as empty.
    expect(missingLegalFields({ ...empty, entityName: "   " })).toContain("entityName");
  });

  it("lists nothing once every required field is filled (fees stay optional)", () => {
    const filled: LegalFacts = {
      entityName: "Example Traders",
      entityType: "sole proprietorship",
      postalAddress: "12 Market Road, Pune 411001",
      grievanceOfficer: { name: "A. Person", email: "privacy@example.test", phone: "+91 98765 43210" },
      governingCity: "Pune",
      fees: null,
    };
    expect(missingLegalFields(filled)).toEqual([]);
    expect(missingLegalFields({ ...filled, grievanceOfficer: { ...filled.grievanceOfficer, email: null } })).toEqual(["grievanceOfficer.email"]);
  });

  it("checks the shipped config the same way and dates the notice", () => {
    expect(missingLegalFields()).toEqual(missingLegalFields(LEGAL));
    expect(NOTICE_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
