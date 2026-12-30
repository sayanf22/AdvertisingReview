/**
 * Release check before go-live (deploy/RUNBOOK.md, "Before go-live"): the legal pages (Terms of Use,
 * Privacy Notice, Pricing, Cancellation and refunds, Contact us, and Shipping and delivery when cards are
 * delivered) need the business facts in src/lib/legal.ts. Lists every field the enabled pages still need,
 * with what it is for, and exits 1, or exits 0 when all are filled.
 *
 *   npm run check:release
 *
 * Not part of `npm test`. deploy/release.sh runs it when APP_ENV=production and stops the release (before
 * the backup, migration and switch) while it fails, unless ALLOW_MISSING_LEGAL=1 is set, which only warns.
 */
import { missingLegalFields } from "../src/lib/legal";

const missing = missingLegalFields();
if (missing.length > 0) {
  console.error(`Legal details missing in src/lib/legal.ts (${missing.length}); the legal pages need them before launch:`);
  for (const { field, need } of missing) console.error(`  - ${field}: ${need}`);
  console.error("See docs/legal-paid-service.md for what each field means.");
  process.exit(1);
}
console.log("Legal details are filled in.");
