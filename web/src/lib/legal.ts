/**
 * Business facts for the Terms of Use and the Privacy Notice (/terms, /privacy) that only the client can
 * give. Every field is null until the client sends it; the pages render nothing for a null field (no
 * label, no placeholder). `npm run check:release` (scripts/check-release.ts) lists the required fields
 * that are still empty and fails, so the site doesn't go live without them (deploy/RUNBOOK.md, "Before
 * go-live"). Sources and open items: docs/legal-dpdp.md.
 */
export type LegalFacts = {
  /** Legal name of the business that runs Designtotap (the Data Fiduciary). */
  entityName: string | null;
  /** For example "sole proprietorship" or "private limited company". */
  entityType: string | null;
  postalAddress: string | null;
  /** The person who answers questions and grievances about personal data (DPDP Act s. 8(9), Rules r. 9). */
  grievanceOfficer: { name: string | null; email: string | null; phone: string | null };
  /** City whose courts hear disputes under the Terms. */
  governingCity: string | null;
  /** Price and payment terms for the card, if the client wants them in the Terms. Optional. */
  fees: string | null;
};

export const LEGAL: LegalFacts = {
  entityName: null,
  entityType: null,
  postalAddress: null,
  grievanceOfficer: { name: null, email: null, phone: null },
  governingCity: null,
  fees: null,
};

/**
 * Version of the Terms and the Privacy Notice (the date they were last changed). Stored on the account
 * with the consent at card sign-up (users.consent_version). Change it whenever the text changes.
 */
export const NOTICE_VERSION = "2026-12-27";

/** Fields that must be filled before launch. `fees` is optional. */
export const REQUIRED_LEGAL_FIELDS = [
  "entityName",
  "entityType",
  "postalAddress",
  "grievanceOfficer.name",
  "grievanceOfficer.email",
  "grievanceOfficer.phone",
  "governingCity",
] as const;

export type LegalField = (typeof REQUIRED_LEGAL_FIELDS)[number];

const valueOf = (legal: LegalFacts, field: LegalField): string | null => {
  switch (field) {
    case "grievanceOfficer.name":
      return legal.grievanceOfficer.name;
    case "grievanceOfficer.email":
      return legal.grievanceOfficer.email;
    case "grievanceOfficer.phone":
      return legal.grievanceOfficer.phone;
    default:
      return legal[field];
  }
};

/** The required fields that are still empty (null or only spaces). */
export function missingLegalFields(legal: LegalFacts = LEGAL): LegalField[] {
  return REQUIRED_LEGAL_FIELDS.filter((field) => !valueOf(legal, field)?.trim());
}
