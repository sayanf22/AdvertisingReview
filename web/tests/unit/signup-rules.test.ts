import { describe, expect, it } from "vitest";
import { displayName } from "@/lib/codes";
import { normalizePhone } from "@/server/cards/claim";
import { canMove, foldLegacySold, isReadyForSetup } from "@/server/cards/states";
import { phonePattern } from "@/server/owner/search";

/** FEAT-0: no card code and no sale step; the phone number is required; cards are named and found. */

describe("sign-up phone number", () => {
  it("accepts an Indian mobile number in the usual ways and stores it as E.164", () => {
    for (const raw of ["98765 43210", "9876543210", "+91 98765-43210", "+919876543210", "919876543210", "09876543210", "(98765) 43210"]) {
      expect(normalizePhone(raw), raw).toBe("+919876543210");
    }
  });

  it("refuses an empty, short, landline-like or foreign number", () => {
    for (const raw of ["", "   ", "12345", "5876543210", "98765432", "987654321012", "+14155550123", "+44 7911 123456", "abc9876543210"]) {
      expect(normalizePhone(raw), raw).toBeNull();
    }
    expect(normalizePhone(null)).toBeNull();
  });
});

describe("card names", () => {
  it("a business card is named after the business, a personal page after the person", () => {
    expect(displayName({ kind: "business", name: "Rakesh Mehra", businessName: "Mehra Sweets" })).toBe("Mehra Sweets");
    expect(displayName({ kind: null, name: "Rakesh Mehra", businessName: "Mehra Sweets" })).toBe("Mehra Sweets");
    expect(displayName({ kind: "personal", name: "Rakesh Mehra", businessName: "Mehra Sweets" })).toBe("Rakesh Mehra");
    expect(displayName({ kind: null, name: "Rakesh Mehra", businessName: null })).toBe("Rakesh Mehra");
    expect(displayName({ kind: "menu", name: "Rakesh Mehra", businessName: "  " })).toBe("Rakesh Mehra");
  });
});

describe("owner search by phone number", () => {
  it("turns a typed number into a pattern for the stored +91 form", () => {
    expect(phonePattern("98765 43210")).toBe("%9876543210%");
    expect(phonePattern("+91-98765-43210")).toBe("%919876543210%");
    expect(phonePattern("098765")).toBe("%98765%");
  });

  it("ignores text that isn't a phone number", () => {
    for (const q of ["rakesh@shop.in", "Mehra Sweets", "AR-7K3M", "12", "B-0001"]) expect(phonePattern(q), q).toBeNull();
  });
});

describe("card states without a sale step", () => {
  it("a card in stock takes a sign-up request; a reject or a cancelled approval puts it back in stock", () => {
    expect(canMove("generated", "in_stock")).toBe(true);
    expect(canMove("in_stock", "claim_pending")).toBe(true);
    expect(canMove("in_stock", "sold")).toBe(false);
    expect(canMove("claim_pending", "in_stock")).toBe(true);
    expect(canMove("claim_pending", "sold")).toBe(false);
    expect(canMove("approved", "in_stock")).toBe(true);
    expect(canMove("held", "in_stock")).toBe(true);
    expect(canMove("held", "sold")).toBe(false);
    expect(canMove("generated", "claim_pending")).toBe(false);
  });

  it("a legacy sold card works exactly like one in stock", () => {
    expect(isReadyForSetup("in_stock")).toBe(true);
    expect(isReadyForSetup("sold")).toBe(true);
    expect(isReadyForSetup("generated")).toBe(false);
    expect(canMove("sold", "claim_pending")).toBe(true);
    expect(foldLegacySold({ in_stock: 2, sold: 3, active: 1 })).toEqual({ in_stock: 5, sold: 0, active: 1 });
    expect(foldLegacySold({ active: 1 })).toEqual({ active: 1 });
  });
});
